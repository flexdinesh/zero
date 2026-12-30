//go:build darwin || linux

package connection

import (
	"context"
	"errors"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestDialUnixRefusesASocketAnotherUserCouldHaveMade(t *testing.T) {
	// t.TempDir paths can exceed sun_path.
	parent, err := os.MkdirTemp("", "zs")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(parent) })
	dir := filepath.Join(parent, "zero")
	socket := filepath.Join(dir, "s")
	if _, err := DialUnix(context.Background(), socket); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("missing directory = %v; want not exist", err)
	}
	if _, err := os.Lstat(dir); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("dialing made the directory: %v", err)
	}
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	dial := func(socket string) error {
		conn, err := DialUnix(context.Background(), socket)
		if err == nil {
			_ = conn.Close()
		}
		return err
	}
	if err := dial(socket); err != nil {
		t.Errorf("own directory = %v", err)
	}

	for _, mode := range []os.FileMode{0o770, 0o707} {
		if err := os.Chmod(dir, mode); err != nil {
			t.Fatal(err)
		}
		if err := dial(socket); err == nil {
			t.Errorf("mode %o was dialed", mode)
		}
		if info, err := os.Lstat(dir); err != nil || info.Mode().Perm() != mode {
			t.Errorf("mode after dialing = %v, %v; want %o unchanged", info.Mode(), err, mode)
		}
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := dial(socket); err != nil {
		t.Errorf("readable directory = %v; the daemon tightens it when it listens", err)
	}

	link := filepath.Join(parent, "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	if err := dial(filepath.Join(link, "s")); err == nil {
		t.Error("a symlinked directory was dialed")
	}
	if err := checkSocketDir(dir, os.Getuid()+1); err == nil {
		t.Error("another user's directory passed")
	}
}
