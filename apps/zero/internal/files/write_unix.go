//go:build darwin || linux

package files

import (
	"errors"
	"io/fs"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

// Writable reports whether zero's user may write name, a file or directory,
// through access(2): nil, or an error that ReadOnlyFileSystem or
// fs.ErrPermission (no permission) matches (decision 0196).
func Writable(name string) error {
	if err := unix.Access(name, unix.W_OK); err != nil {
		return &fs.PathError{Op: "access", Path: name, Err: err}
	}
	return nil
}

// ReadOnlyFileSystem reports whether err, from Writable or a write, says the
// file system is mounted read-only.
func ReadOnlyFileSystem(err error) bool {
	return errors.Is(err, unix.EROFS)
}

// fileGroup is info's group id.
func fileGroup(info fs.FileInfo) (int, bool) {
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, false
	}
	return int(stat.Gid), true
}

// soleOwnedLink reports whether info is a file with one link, owned by the
// effective user: replacing it loses no other name or owner.
func soleOwnedLink(info fs.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Nlink == 1 && int(stat.Uid) == os.Geteuid()
}
