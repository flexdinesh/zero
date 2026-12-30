//go:build darwin || linux

package connection

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
)

// CheckSocket refuses a daemon socket another user could have made: its
// directory must be a real directory, not a symlink, that this user owns and
// no one else can write. Without XDG_RUNTIME_DIR the directory is in the
// shared /tmp, where another user can create it first (decision 0218). A
// missing directory is fs.ErrNotExist: no daemon runs. Nothing is created or
// changed; the daemon prepares its directory when it listens.
func CheckSocket(socket string) error {
	return checkSocketDir(filepath.Dir(socket), os.Getuid())
}

func checkSocketDir(dir string, uid int) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return fmt.Errorf("inspect daemon directory: %w", err)
	}
	if !info.IsDir() {
		return fmt.Errorf("daemon directory %s is not a directory", dir)
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return fmt.Errorf("inspect daemon directory %s: %w", dir, fs.ErrInvalid)
	}
	if int(stat.Uid) != uid {
		return fmt.Errorf("daemon directory %s is owned by another user", dir)
	}
	if info.Mode().Perm()&0o022 != 0 {
		return fmt.Errorf("daemon directory %s can be written by other users; run chmod 700 on it", dir)
	}
	return nil
}
