//go:build unix

package gitwrite

import (
	"os/exec"
	"syscall"
)

// detach runs command in its own session, away from any terminal, and makes
// cancelling it ask the whole group to end, so git drops its locks.
func detach(command *exec.Cmd) {
	command.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	command.Cancel = func() error { return syscall.Kill(-command.Process.Pid, syscall.SIGTERM) }
}

// killGroup ends what is left of a cancelled command's group.
func killGroup(command *exec.Cmd) {
	if command.Process != nil {
		_ = syscall.Kill(-command.Process.Pid, syscall.SIGKILL)
	}
}
