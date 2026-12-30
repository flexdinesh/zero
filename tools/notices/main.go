// Command notices writes the third-party notices Zero ships (decision 0219):
// every Go module linked into the CLI and the desktop app, every npm package
// in the web bundle, and the work copied or adapted by hand, with their
// licence texts. It fails on a missing or unknown licence text and on a
// licence outside the allowlist.
//
// Run it from the repository root after `pnpm build:web`, which lists the
// bundled packages.
package main

import (
	"bytes"
	"compress/gzip"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const (
	partZero    = "zero"
	partWeb     = "web"
	partDesktop = "desktop"
)

func main() {
	root := flag.String("root", ".", "repository root")
	out := flag.String("out", "apps/zero/internal/notices/embedded/THIRD_PARTY_NOTICES.txt.gz", "gzip file to write, relative to the root")
	parts := flag.String("parts", "zero,web,desktop", "what to cover; validation images check the desktop app apart from the CLI")
	flag.Parse()
	if err := run(*root, *out, strings.Split(*parts, ",")); err != nil {
		fmt.Fprintf(os.Stderr, "third-party notices:\n%v\n", err)
		os.Exit(1)
	}
}

func run(root, out string, parts []string) error {
	var components []component
	for _, part := range parts {
		var found []component
		var err error
		switch part {
		case partZero:
			found, err = goComponents(partZero, filepath.Join(root, "apps/zero"), nil)
		case partDesktop:
			// Its own module outside go.work; its go line picks the toolchain.
			found, err = goComponents(partDesktop, filepath.Join(root, "apps/desktop"), []string{"GOWORK=off"})
		case partWeb:
			found, err = webComponents(filepath.Join(root, "apps/web/bundled-packages.json"))
		default:
			err = fmt.Errorf("unknown part %q", part)
		}
		if err != nil {
			return err
		}
		components = append(components, found...)
	}
	copied, err := copiedComponents(root, parts, components)
	if err != nil {
		return err
	}
	components = append(components, copied...)
	if err := check(components); err != nil {
		return err
	}
	document := render(components)
	if !filepath.IsAbs(out) {
		out = filepath.Join(root, out)
	}
	var compressed bytes.Buffer
	writer, err := gzip.NewWriterLevel(&compressed, gzip.BestCompression)
	if err != nil {
		return err
	}
	_, writeErr := writer.Write(document)
	if err := errors.Join(writeErr, writer.Close()); err != nil {
		return err
	}
	if err := os.WriteFile(out, compressed.Bytes(), 0o644); err != nil {
		return err
	}
	fmt.Printf("Third-party notices: %d components, %d bytes (%d compressed), licenses %s\n",
		len(components), len(document), compressed.Len(), strings.Join(allLicenses(components), ", "))
	return nil
}

func allLicenses(components []component) []string {
	var ids []string
	for _, c := range components {
		ids = append(ids, c.licenses()...)
	}
	slices.Sort(ids)
	return slices.Compact(ids)
}
