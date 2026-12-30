//go:build !darwin && !linux

package files

import (
	"io/fs"
	"os"
)

// Writable reports whether name, a file or directory, is writable by its
// mode bits: nil, or an error fs.ErrPermission matches. Only macOS and Linux
// check access(2) (decision 0196).
func Writable(name string) error {
	info, err := os.Stat(name)
	if err != nil {
		return err
	}
	if info.Mode().Perm()&0o200 == 0 {
		return &fs.PathError{Op: "access", Path: name, Err: fs.ErrPermission}
	}
	return nil
}

// ReadOnlyFileSystem reports whether err says the file system is read-only;
// it cannot tell here.
func ReadOnlyFileSystem(error) bool { return false }

// fileGroup cannot tell groups here.
func fileGroup(fs.FileInfo) (int, bool) { return 0, false }

// soleOwnedLink cannot tell links or owners here, so writes stay in place.
func soleOwnedLink(fs.FileInfo) bool { return false }
