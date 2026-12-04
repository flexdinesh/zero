// Package version reports zero build metadata.
package version

import (
	"runtime/debug"
	"strings"

	"github.com/flexdinesh/zero/pkg/buildidentity"
)

var (
	Version = "dev"
	Commit  = ""
	Date    = ""
	// InstallMethod names the package manager that built this binary, for
	// `zero update` (decision 0147). Empty for release and source builds.
	InstallMethod = ""

	readBuildInfo = debug.ReadBuildInfo
)

// String returns the CLI name and available build metadata.
func String() string {
	version, commit, date := metadata()

	parts := []string{buildidentity.Name(), version}
	if strings.TrimSpace(commit) != "" {
		parts = append(parts, commit)
	}
	if strings.TrimSpace(date) != "" {
		parts = append(parts, date)
	}
	return strings.Join(parts, " ")
}

// Short is the installation name and version shown at server startup.
func Short() string { return buildidentity.Name() + " " + Number() }

// Number returns the resolved release or development version.
func Number() string {
	version, _, _ := metadata()
	return version
}

// Details returns the resolved version, commit, and build date; commit and
// date are empty when unknown.
func Details() (string, string, string) { return metadata() }

func metadata() (string, string, string) {
	version := Version
	commit := Commit
	date := Date
	if version == "dev" {
		if info, ok := readBuildInfo(); ok && info.Main.Version != "" && info.Main.Version != "(devel)" {
			version = strings.TrimPrefix(info.Main.Version, "v")
			commit = buildSetting(info, "vcs.revision", commit)
			date = buildSetting(info, "vcs.time", date)
		}
	}
	return version, commit, date
}

func buildSetting(info *debug.BuildInfo, key, fallback string) string {
	if fallback != "" {
		return fallback
	}
	for _, setting := range info.Settings {
		if setting.Key == key {
			return setting.Value
		}
	}
	return ""
}
