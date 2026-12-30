package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

func benchCommand(t *testing.T, args ...string) (string, error) {
	t.Helper()
	// The servers it launches are this test binary running as zero.
	t.Setenv("ZERO_CMD_TEST_EXEC", "1")
	t.Setenv("HOME", t.TempDir())
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	root := &cobra.Command{Use: "zero", SilenceErrors: true, SilenceUsage: true}
	root.AddCommand(newBenchCommand())
	var output bytes.Buffer
	root.SetOut(&output)
	root.SetArgs(append([]string{"bench"}, args...))
	err := root.ExecuteContext(t.Context())
	return output.String(), err
}

func benchFolder(t *testing.T) string {
	t.Helper()
	folder := t.TempDir()
	for _, name := range []string{"a.txt", "b.txt", "c.txt"} {
		if err := os.WriteFile(filepath.Join(folder, name), []byte(name), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return folder
}

func TestBenchMeasuresAFolder(t *testing.T) {
	output, err := benchCommand(t, benchFolder(t), "--runs", "2", "--json")
	if err != nil {
		t.Fatal(err)
	}
	var report benchReport
	if err := json.Unmarshal([]byte(output), &report); err != nil {
		t.Fatalf("%v in %s", err, output)
	}
	if report.Files != 3 || report.Runs != 2 {
		t.Fatalf("files = %d, runs = %d; want 3 and 2", report.Files, report.Runs)
	}
	for name, measured := range map[string]benchRange{
		"first response": report.FirstResponseMS, "file tree": report.FileTreeMS, "memory": report.MemoryBytes,
	} {
		if measured.Min <= 0 || measured.Median < measured.Min || measured.Max < measured.Median {
			t.Errorf("%s = %+v, want a positive ordered range", name, measured)
		}
	}
	if report.ChangesMS != nil {
		t.Errorf("changes = %+v outside a repository, want none", report.ChangesMS)
	}
}

func TestBenchMeasuresChangesInARepository(t *testing.T) {
	folder := benchFolder(t)
	if output, err := exec.CommandContext(t.Context(), "git", "-C", folder, "init", "--quiet").CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	output, err := benchCommand(t, folder, "--runs", "1")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"3 files", "first response", "file tree", "uncommitted changes", "server memory", "median of 1 launch,"} {
		if !strings.Contains(output, want) {
			t.Errorf("output has no %q:\n%s", want, output)
		}
	}
}

func TestBenchRefusesBadInput(t *testing.T) {
	if _, err := benchCommand(t); !errors.Is(err, errNoBenchPath) {
		t.Errorf("no path: err = %v, want errNoBenchPath", err)
	}
	if named := cliName("z").explainError(errNoBenchPath); !strings.Contains(named.Error(), "`z bench .`") {
		t.Errorf("renamed: err = %v, want `z bench .`", named)
	}
	for _, runs := range []string{"0", "101"} {
		if _, err := benchCommand(t, t.TempDir(), "--runs", runs); err == nil || !strings.Contains(err.Error(), "--runs") {
			t.Errorf("--runs %s: err = %v", runs, err)
		}
	}
	if _, err := benchCommand(t, filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Error("a missing folder was measured")
	}
}

func TestBenchReportsAServerThatStops(t *testing.T) {
	executable := filepath.Join(t.TempDir(), "zero")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\necho broken install >&2\nexit 1\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	_, err := bench(t.Context(), executable, t.TempDir(), 1)
	if err == nil || !strings.Contains(err.Error(), "broken install") {
		t.Fatalf("err = %v, want the server's own message", err)
	}
}

func TestSummarizeTakesTheMedian(t *testing.T) {
	values := []benchRun{{memory: 40}, {memory: 10}, {memory: 20}, {memory: 30}}
	memory := func(run benchRun) float64 { return float64(run.memory) }
	if got, want := summarize(values, memory), (benchRange{Median: 25, Min: 10, Max: 40}); got != want {
		t.Errorf("even = %+v, want %+v", got, want)
	}
	if got, want := summarize(values[:3], memory), (benchRange{Median: 20, Min: 10, Max: 40}); got != want {
		t.Errorf("odd = %+v, want %+v", got, want)
	}
}

func TestGroupThousands(t *testing.T) {
	for value, want := range map[int]string{7: "7", 999: "999", 1687: "1,687", 16825: "16,825", 1234567: "1,234,567"} {
		if got := groupThousands(value); got != want {
			t.Errorf("groupThousands(%d) = %q, want %q", value, got, want)
		}
	}
}
