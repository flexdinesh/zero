package cmd

import (
	"bytes"
	"strings"
	"testing"
)

func TestLicensesPrintsZerosLicenseFirst(t *testing.T) {
	root := newRootCommandWith(nil, nil)
	var out bytes.Buffer
	root.SetOut(&out)
	root.SetArgs([]string{"licenses"})
	if err := root.Execute(); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out.String(), "MIT License\n\nCopyright (c) ") || !strings.Contains(out.String(), "hird-party notices") {
		t.Fatalf("printed %q", out.String())
	}
}
