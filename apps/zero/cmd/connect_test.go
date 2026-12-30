package cmd

import (
	"io"
	"os"
	"strings"
	"testing"
)

func TestConnectTextReadsStandardInput(t *testing.T) {
	piped := func(io.Writer) bool { return false }
	const text = "10.0.0.5:7971/credential/home/me/code"
	for name, test := range map[string]struct{ argument, stdin, want string }{
		"argument leaves standard input": {text, "other", text},
		"no newline":                     {"-", text, text},
		"newline":                        {"-", text + "\n", text},
		"carriage return":                {"-", text + "\r\n", text},
		"one newline only":               {"-", text + "\n\n", text + "\n"},
		"longest":                        {"-", strings.Repeat("a", maxConnectText), strings.Repeat("a", maxConnectText)},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := connectText(test.argument, strings.NewReader(test.stdin), piped)
			if err != nil || got != test.want {
				t.Fatalf("connectText() = %q, %v, want %q", got, err, test.want)
			}
		})
	}
}

func TestConnectTextRejectsStandardInput(t *testing.T) {
	piped := func(io.Writer) bool { return false }
	for name, test := range map[string]struct{ stdin, want string }{
		"empty":    {"", "standard input is empty"},
		"newline":  {"\n", "standard input is empty"},
		"too long": {strings.Repeat("a", maxConnectText+1), "at most 65536 bytes"},
	} {
		t.Run(name, func(t *testing.T) {
			if got, err := connectText("-", strings.NewReader(test.stdin), piped); err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("connectText() = %q, %v, want %q", got, err, test.want)
			}
		})
	}
	// A terminal with nothing piped would wait for typing: refuse, never read.
	input, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = input.Close(); _ = writer.Close() })
	if _, err := connectText("-", input, func(io.Writer) bool { return true }); err == nil || !strings.Contains(err.Error(), "pipe it in") {
		t.Fatalf("connectText() on a terminal = %v", err)
	}
}

// Text from standard input gets the same checks as an argument, and the error
// does not repeat it.
func TestConnectCommandValidatesStandardInput(t *testing.T) {
	command := newConnectCommand()
	command.SetArgs([]string{"-"})
	command.SetIn(strings.NewReader("nonsense\n"))
	command.SetOut(io.Discard)
	command.SetErr(io.Discard)
	err := command.Execute()
	if err == nil || !strings.Contains(err.Error(), "not a zero connection string") || strings.Contains(err.Error(), "nonsense") {
		t.Fatalf("connect - = %v", err)
	}
}
