// Package buildidentity identifies the installation that owns this process.
// The CLI filename is independently selectable at install time.
package buildidentity

// Channel is set to "dev" at link time for isolated development installs.
// Releases and ordinary builds use the stable installation by default.
var Channel string

// Name is the canonical command, state directory name, and desktop URL scheme.
func Name() string {
	if Channel == "dev" {
		return "zero-dev"
	}
	return "zero"
}

// DisplayName is the name of the installed desktop app.
func DisplayName() string {
	if Channel == "dev" {
		return "Zero Dev"
	}
	return "Zero"
}
