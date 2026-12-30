//go:build !darwin && !linux

package connection

// CheckSocket accepts any socket: the daemon supports macOS and Linux only.
func CheckSocket(string) error { return nil }
