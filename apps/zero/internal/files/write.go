package files

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// Saving files (decision 0196). Callers resolve names first, through an
// Index, ResolveFile, or ResolveInScope, so a write goes to a symlink's
// target and the link stays.

// WriteFile replaces the content of name, the absolute, symlink-evaluated
// path of an existing regular file. It replaces the file atomically when
// that loses nothing: a regular file with one link, owned by zero's user,
// in a directory zero can write. Then a temporary file in the same
// directory takes the content and the file's mode and is renamed over it.
// Otherwise, as for a hard link, another user's file, or a directory zero
// cannot write, the file is truncated and written in place.
func WriteFile(name string, content []byte) error {
	info, err := os.Lstat(name)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("write %s: not a regular file", name)
	}
	if soleOwnedLink(info) && Writable(filepath.Dir(name)) == nil {
		return replace(name, info, content)
	}
	return overwrite(name, content)
}

// CreateFile creates name, which must not exist (fs.ErrExist if it does),
// with content: mode 0666 before the umask.
func CreateFile(name string, content []byte) error {
	file, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666)
	if err != nil {
		return err
	}
	if err := finish(file, content); err != nil {
		_ = os.Remove(name)
		return err
	}
	return nil
}

// replace writes content to a temporary file beside name with name's mode
// and group, syncs it, and renames it over name.
func replace(name string, info fs.FileInfo, content []byte) (err error) {
	mode := info.Mode()
	dir := filepath.Dir(name)
	temp, err := os.CreateTemp(dir, "."+filepath.Base(name)+".zero-*")
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = os.Remove(temp.Name())
		}
	}()
	if err := temp.Chmod(mode & (fs.ModePerm | fs.ModeSetuid | fs.ModeSetgid | fs.ModeSticky)); err != nil {
		_ = temp.Close()
		return err
	}
	// A new file takes the user's or the directory's group; keep the
	// original's where the user may (best effort, as chgrp would).
	if group, ok := fileGroup(info); ok {
		_ = temp.Chown(-1, group)
	}
	if err := finish(temp, content); err != nil {
		return err
	}
	if err := os.Rename(temp.Name(), name); err != nil {
		return err
	}
	if directory, err := os.Open(dir); err == nil {
		_ = directory.Sync()
		_ = directory.Close()
	}
	return nil
}

// overwrite truncates name and writes content into the same file.
func overwrite(name string, content []byte) error {
	file, err := os.OpenFile(name, os.O_WRONLY|os.O_TRUNC, 0)
	if err != nil {
		return err
	}
	return finish(file, content)
}

// finish writes content to file, syncs, and closes it.
func finish(file *os.File, content []byte) error {
	_, err := file.Write(content)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	return err
}

// ResolveInRoot returns the absolute path of the regular file at the
// slash-separated rel below root that a scan reading every directory would
// index, whether or not a scan read its directory (decision 0206): every
// directory on the way is a real directory below root, none .git or always
// skipped, and the file itself is a regular file, not a symlink. Paths that
// leave root are ErrPathEscape; paths a scan would never index are
// ErrNotIndexed.
func ResolveInRoot(root, rel string) (string, error) {
	resolved, err := ResolveInScope(root, rel)
	if err != nil {
		return "", err
	}
	info, err := os.Lstat(resolved)
	if err != nil {
		return "", fmt.Errorf("inspect %q: %w", rel, err)
	}
	if !info.Mode().IsRegular() {
		return "", ErrNotIndexed
	}
	return resolved, nil
}

// ResolveInScope returns the absolute path of the slash-separated rel below
// root where a scan reading every directory would index it, for a file that
// may not exist yet, such as one deleted on disk that a save recreates
// (decisions 0196, 0206). Every directory on the way must be a real
// directory below root: no symlink, which scans never follow, and none .git
// or always skipped. The file itself is not inspected. Paths that leave
// root are ErrPathEscape; paths a scan would not index are ErrNotIndexed.
func ResolveInScope(root, rel string) (string, error) {
	if rel == "" || filepath.IsAbs(rel) || strings.HasPrefix(filepath.ToSlash(rel), "/") {
		return "", ErrPathEscape
	}
	clean := path.Clean(filepath.ToSlash(rel))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", ErrPathEscape
	}
	parts := strings.Split(clean, "/")
	dirs := parts[:len(parts)-1]
	if parts[len(parts)-1] == ".git" {
		return "", ErrNotIndexed
	}
	for _, dir := range dirs {
		if Excluded(dir) {
			return "", ErrNotIndexed
		}
	}
	canonicalRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", fmt.Errorf("resolve root: %w", err)
	}
	parent := filepath.Join(canonicalRoot, filepath.FromSlash(path.Dir(clean)))
	resolved, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return "", fmt.Errorf("resolve %q: %w", path.Dir(clean), err)
	}
	if !Within(canonicalRoot, resolved) {
		return "", ErrPathEscape
	}
	if resolved != parent {
		return "", ErrNotIndexed
	}
	info, err := os.Stat(resolved)
	if err != nil {
		return "", fmt.Errorf("inspect %q: %w", path.Dir(clean), err)
	}
	if !info.IsDir() {
		return "", errors.New("resolve " + path.Dir(clean) + ": not a directory")
	}
	return filepath.Join(resolved, filepath.FromSlash(parts[len(parts)-1])), nil
}
