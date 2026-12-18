//go:build !unix

package gitwrite

import "os/exec"

func detach(*exec.Cmd) {}

func killGroup(*exec.Cmd) {}
