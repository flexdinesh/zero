// Package notices holds Zero's license and the third-party notices of the
// software it contains (decision 0219). tools/notices writes the notices at
// build time; a build without them has only the license.
package notices

import (
	"compress/gzip"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
)

// File is the notices' name in every package.
const File = "THIRD_PARTY_NOTICES.txt"

// license is the repository's LICENSE, which this module cannot reach.
//
//go:embed LICENSE
var license string

//go:embed all:embedded
var embedded embed.FS

// Write writes the license, then the third-party notices. They stay
// compressed in the binary and are never held in memory whole.
func Write(w io.Writer) error {
	files, err := fs.Sub(embedded, "embedded")
	if err != nil {
		return err
	}
	return write(w, files)
}

func write(w io.Writer, files fs.FS) error {
	if _, err := fmt.Fprintf(w, "%s\n", license); err != nil {
		return err
	}
	compressed, err := files.Open(File + ".gz")
	if errors.Is(err, fs.ErrNotExist) {
		_, err := fmt.Fprintln(w, "This build was made without its third-party notices. Release builds contain them;\nto add them to a source build, run `mise run notices` before building.")
		return err
	}
	if err != nil {
		return err
	}
	defer func() { _ = compressed.Close() }()
	text, err := gzip.NewReader(compressed)
	if err != nil {
		return fmt.Errorf("read the third-party notices: %w", err)
	}
	if _, err := io.Copy(w, text); err != nil {
		return fmt.Errorf("read the third-party notices: %w", err)
	}
	return text.Close()
}
