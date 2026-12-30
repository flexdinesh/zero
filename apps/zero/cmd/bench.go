package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/fatih/color"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/version"
	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/client"
	"github.com/flexdinesh/zero/pkg/contract"
	"github.com/spf13/cobra"
)

const (
	defaultBenchRuns = 10
	maxBenchRuns     = 100
	// benchPoll is how often a launching server is asked for its first
	// response, and so the most a launch is overstated by.
	benchPoll = 200 * time.Microsecond
	// benchRunTimeout bounds one launch and its reads.
	benchRunTimeout = 60 * time.Second
	// benchStopTimeout is how long a server has to stop before it is killed.
	benchStopTimeout = 5 * time.Second
)

var errNoBenchPath = errors.New("pass a folder to measure, as in `" + buildidentity.Name() + " bench .`")

// benchRun is what one fresh server measured.
type benchRun struct {
	firstResponse time.Duration
	fileTree      time.Duration
	changes       time.Duration
	memory        uint64
	files         int
	unread        int
	repository    bool
}

// benchRange summarizes one measure over every run.
type benchRange struct {
	Median float64 `json:"median"`
	Min    float64 `json:"min"`
	Max    float64 `json:"max"`
}

// benchReport is `zero bench --json`.
type benchReport struct {
	Version  string `json:"version"`
	Platform string `json:"platform"`
	// CPU is the processor's name, "" when the system does not say.
	CPU    string `json:"cpu"`
	Folder string `json:"folder"`
	// Files are the ones the tree lists; UnreadFolders were left for later
	// (decision 0206).
	Files           int        `json:"files"`
	UnreadFolders   int        `json:"unreadFolders"`
	Runs            int        `json:"runs"`
	FirstResponseMS benchRange `json:"firstResponseMs"`
	FileTreeMS      benchRange `json:"fileTreeMs"`
	// ChangesMS is absent outside a git repository.
	ChangesMS   *benchRange `json:"changesMs,omitempty"`
	MemoryBytes benchRange  `json:"memoryBytes"`
}

func newBenchCommand() *cobra.Command {
	var runs int
	var asJSON bool
	command := &cobra.Command{
		Use:   "bench <path>",
		Short: "Measure how fast Zero opens a folder, and its memory",
		Long: "Launches a fresh Zero server for the folder again and again, times what a page\n" +
			"asks for first, and reads the server's memory. Nothing opens, and running\n" +
			"servers are left alone. The browser or app window is not measured.",
		Args:          cobra.MaximumNArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(command *cobra.Command, args []string) error {
			name := cliName(command.Root().Name())
			if len(args) == 0 {
				return name.explainError(errNoBenchPath)
			}
			if runs < 1 || runs > maxBenchRuns {
				return fmt.Errorf("--runs must be between 1 and %d", maxBenchRuns)
			}
			executable, err := os.Executable()
			if err != nil {
				return err
			}
			report, err := bench(command.Context(), executable, args[0], runs)
			if err != nil {
				return err
			}
			if asJSON {
				encoder := json.NewEncoder(command.OutOrStdout())
				encoder.SetIndent("", "  ")
				return encoder.Encode(report)
			}
			writeBench(command.OutOrStdout(), report)
			return nil
		},
	}
	command.Flags().IntVar(&runs, "runs", defaultBenchRuns, "how many launches to measure, after one to warm up")
	command.Flags().BoolVar(&asJSON, "json", false, "print the result as JSON")
	return command
}

// bench measures runs launches of executable on path, after one that only
// warms the disk cache.
func bench(ctx context.Context, executable, path string, runs int) (benchReport, error) {
	// The server resolves the folder the same way, so both name one project.
	rootSet, err := projects.NewRootSet([]string{path})
	if err != nil {
		return benchReport{}, err
	}
	folder := rootSet.List()[0]
	if _, err := benchLaunch(ctx, executable, folder); err != nil {
		return benchReport{}, err
	}
	measured := make([]benchRun, 0, runs)
	for range runs {
		run, err := benchLaunch(ctx, executable, folder)
		if err != nil {
			return benchReport{}, err
		}
		measured = append(measured, run)
	}
	last := measured[len(measured)-1]
	report := benchReport{
		Version:         version.Short(),
		Platform:        goruntime.GOOS + "/" + goruntime.GOARCH,
		CPU:             cpuName(ctx),
		Folder:          folder,
		Files:           last.files,
		UnreadFolders:   last.unread,
		Runs:            runs,
		FirstResponseMS: summarize(measured, func(run benchRun) float64 { return milliseconds(run.firstResponse) }),
		FileTreeMS:      summarize(measured, func(run benchRun) float64 { return milliseconds(run.fileTree) }),
		MemoryBytes:     summarize(measured, func(run benchRun) float64 { return float64(run.memory) }),
	}
	if last.repository {
		changes := summarize(measured, func(run benchRun) float64 { return milliseconds(run.changes) })
		report.ChangesMS = &changes
	}
	return report, nil
}

// benchLaunch starts one server as `zero browser` does, reads what a page
// reads first, and stops it.
func benchLaunch(ctx context.Context, executable, folder string) (_ benchRun, err error) {
	ctx, cancel := context.WithTimeout(ctx, benchRunTimeout)
	defer cancel()
	port, err := freePort()
	if err != nil {
		return benchRun{}, err
	}
	base := "http://" + net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	command := exec.CommandContext(ctx, executable, "browser", folder, "--no-open", "--host", "127.0.0.1", "--port", strconv.Itoa(port))
	command.Env = append(os.Environ(), "ZERO_NO_UPDATE_CHECK=1")
	command.Cancel = func() error { return command.Process.Signal(syscall.SIGTERM) }
	command.WaitDelay = benchStopTimeout
	var stderr bytes.Buffer
	command.Stderr = &stderr

	started := time.Now()
	if err := command.Start(); err != nil {
		return benchRun{}, fmt.Errorf("start the server: %w", err)
	}
	exited := make(chan struct{})
	go func() {
		_ = command.Wait()
		close(exited)
	}()
	defer func() {
		cancel()
		<-exited
	}()

	var run benchRun
	if err := awaitFirstResponse(ctx, base, exited); err != nil {
		if message := strings.TrimSpace(stderr.String()); message != "" {
			return benchRun{}, fmt.Errorf("%w: %s", err, message)
		}
		return benchRun{}, err
	}
	run.firstResponse = time.Since(started)

	api := client.NewTCP(base)
	started = time.Now()
	tree, err := api.Tree(ctx, contract.TreeRequest{Project: folder})
	if err != nil {
		return benchRun{}, fmt.Errorf("read the file tree: %w", err)
	}
	run.fileTree = time.Since(started)
	run.files, run.unread = tree.FileCount, tree.UnreadCount

	started = time.Now()
	changes, err := api.Changes(ctx, folder)
	if err != nil {
		return benchRun{}, fmt.Errorf("read the uncommitted changes: %w", err)
	}
	run.changes, run.repository = time.Since(started), changes.Repository

	run.memory, err = processMemory(ctx, command.Process.Pid)
	if err != nil {
		return benchRun{}, fmt.Errorf("read the server's memory: %w", err)
	}
	return run, nil
}

// awaitFirstResponse asks for the page until the server sends it whole.
func awaitFirstResponse(ctx context.Context, base string, exited <-chan struct{}) error {
	transport := &http.Transport{Proxy: nil}
	defer transport.CloseIdleConnections()
	page := &http.Client{Transport: transport}
	for {
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/", nil)
		if err != nil {
			return err
		}
		response, err := page.Do(request)
		if err == nil {
			_, err = io.Copy(io.Discard, response.Body)
			_ = response.Body.Close()
			if err == nil && response.StatusCode != http.StatusOK {
				return fmt.Errorf("the server answered %s", response.Status)
			}
			if err == nil {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("the server did not answer: %w", ctx.Err())
		case <-exited:
			return errors.New("the server stopped before it answered")
		case <-time.After(benchPoll):
		}
	}
}

func freePort() (int, error) {
	listener, err := listen("127.0.0.1", 0)
	if err != nil {
		return 0, err
	}
	defer func() { _ = listener.Close() }()
	return listenerPort(listener.Addr())
}

// processMemory is a process's resident memory: /proc on Linux, else ps.
func processMemory(ctx context.Context, pid int) (uint64, error) {
	if data, err := os.ReadFile(filepath.Join("/proc", strconv.Itoa(pid), "statm")); err == nil {
		fields := strings.Fields(string(data))
		if len(fields) < 2 {
			return 0, errors.New("resident pages unavailable")
		}
		pages, err := strconv.ParseUint(fields[1], 10, 64)
		return pages * uint64(os.Getpagesize()), err
	}
	output, err := exec.CommandContext(ctx, "ps", "-o", "rss=", "-p", strconv.Itoa(pid)).Output()
	if err != nil {
		return 0, err
	}
	kilobytes, err := strconv.ParseUint(strings.TrimSpace(string(output)), 10, 64)
	return kilobytes * 1024, err
}

// cpuName is the processor's marketing name, "" when unknown.
func cpuName(ctx context.Context) string {
	if goruntime.GOOS == "darwin" {
		output, err := exec.CommandContext(ctx, "sysctl", "-n", "machdep.cpu.brand_string").Output()
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(output))
	}
	data, err := os.ReadFile("/proc/cpuinfo")
	if err != nil {
		return ""
	}
	for line := range strings.Lines(string(data)) {
		if key, value, ok := strings.Cut(line, ":"); ok && strings.TrimSpace(key) == "model name" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func milliseconds(duration time.Duration) float64 {
	return float64(duration.Microseconds()) / 1000
}

func summarize(runs []benchRun, measure func(benchRun) float64) benchRange {
	values := make([]float64, 0, len(runs))
	for _, run := range runs {
		values = append(values, measure(run))
	}
	slices.Sort(values)
	middle := len(values) / 2
	median := values[middle]
	if len(values)%2 == 0 {
		median = (values[middle-1] + values[middle]) / 2
	}
	return benchRange{Median: median, Min: values[0], Max: values[len(values)-1]}
}

func writeBench(output io.Writer, report benchReport) {
	output = terminalWriter(output)
	heading := color.New(color.Bold, color.FgHiMagenta)
	label := color.New(color.Faint)
	path := color.New(color.FgHiBlue)
	value := color.New(color.Bold)

	machine := report.CPU
	if machine == "" {
		machine = report.Platform
	}
	_, _ = fmt.Fprintf(output, "  %s%s\n", heading.Sprint(report.Version), label.Sprint("  "+machine))
	files := groupThousands(report.Files) + " files"
	if report.Files == 1 {
		files = "1 file"
	}
	if report.UnreadFolders > 0 {
		files += ", " + groupThousands(report.UnreadFolders) + " folders not scanned"
	}
	_, _ = fmt.Fprintf(output, "  %s%s\n\n", path.Sprint(report.Folder), label.Sprint("  "+files))

	row := func(name string, measured benchRange, format func(float64) string) {
		_, _ = fmt.Fprintf(output, "  %s%s%s\n", label.Sprintf("%-22s", name),
			value.Sprintf("%9s", format(measured.Median)),
			label.Sprintf("   %s to %s", format(measured.Min), format(measured.Max)))
	}
	row("first response", report.FirstResponseMS, benchMilliseconds)
	row("file tree", report.FileTreeMS, benchMilliseconds)
	if report.ChangesMS != nil {
		row("uncommitted changes", *report.ChangesMS, benchMilliseconds)
	}
	row("server memory", report.MemoryBytes, func(bytes float64) string { return fmt.Sprintf("%.0f MB", bytes/(1<<20)) })

	launches := strconv.Itoa(report.Runs) + " launches"
	if report.Runs == 1 {
		launches = "1 launch"
	}
	_, _ = fmt.Fprintf(output, "\n  %s\n", label.Sprintf("median of %s, then fastest to slowest. the browser or app window is extra.", launches))
}

func benchMilliseconds(value float64) string {
	switch {
	case value < 100:
		return fmt.Sprintf("%.1f ms", value)
	case value < 1000:
		return fmt.Sprintf("%.0f ms", value)
	default:
		return fmt.Sprintf("%.1f s", value/1000)
	}
}

// groupThousands writes 16825 as 16,825.
func groupThousands(value int) string {
	digits := strconv.Itoa(value)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "," + digits[i:]
	}
	return digits
}
