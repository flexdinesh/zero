package main

import (
	"embed"
	"fmt"
	"os"
	"path/filepath"
	"slices"
)

//go:embed texts
var texts embed.FS

const standardLibrary = "Go standard library and runtime"

// goLicenseFiles limits a module to the licence files, relative to its root,
// that cover what is linked. filepath-securejoin is BSD-3-Clause, except
// pathrs-lite, which is MPL-2.0 and not linked; a linked file that says
// MPL-2.0 fails the run. The standard library's other file covers the
// BoringCrypto objects, linked only under GOEXPERIMENT=boringcrypto.
var goLicenseFiles = map[string][]string{
	standardLibrary:                         {"LICENSE"},
	"github.com/cyphar/filepath-securejoin": {"LICENSE.BSD"},
}

// unshipped names a licence in a component's text that covers only files Zero
// does not ship. The MCP SDK's CC-BY-4.0 covers its documentation.
var unshipped = map[string]string{
	"github.com/modelcontextprotocol/go-sdk": "CC-BY-4.0",
}

type npmRule struct {
	// only names the files to read; nil is all of them.
	only []string
	// until cuts the files where they stop covering what ships.
	until string
	// text is a file under texts/ for a package that ships none.
	text string
}

// npmLicenseFiles corrects packages whose files do not match what ships. Vite
// and Rolldown contribute only small runtime helpers, not their own bundled
// dependencies.
var npmLicenseFiles = map[string]npmRule{
	"lru_map":  {text: "lru_map.txt"},
	"rolldown": {only: []string{"LICENSE"}},
	"vite":     {only: []string{"LICENSE.md"}, until: "# Licenses of bundled dependencies"},
}

// copiedWork is work copied or adapted by hand, by Zero or by a dependency
// that does not carry the notice itself.
type copiedWork struct {
	part, name string
	// with is the component that brings it, which must still be there; ""
	// for Zero's own source.
	with string
	note string
	// text is a file under texts/; file is one in the repository.
	text, file string
}

// copiedWorks is every such work. Add an entry with the copied code.
var copiedWorks = []copiedWork{
	{part: partZero, name: "px0", note: "https://github.com/px0-ai/px0. Process sampling in apps/zero/internal/app/metrics.go is adapted from it.", file: "apps/zero/internal/web/vendor/PX0-LICENSE.txt"},
	{part: partZero, name: "jsdiff", note: "https://github.com/kpdecker/jsdiff. The line diff search in apps/zero/internal/diff follows it.", text: "jsdiff.txt"},
	{part: partZero, name: "Pierre Diffs", note: "https://github.com/pierrecomputer/pierre. The change realignment in apps/zero/internal/diff/realign.go is a modified port of it.", text: "pierre.txt"},
	{part: partWeb, name: "Omarchy", note: "https://github.com/basecamp/omarchy. Named color themes are derived from its palettes, with changed lightness.", text: "omarchy.txt"},
	{part: partWeb, name: "Dracula", note: "https://github.com/dracula/dracula-theme. The Dracula color theme is derived from its palette.", text: "dracula.txt"},
	{part: partWeb, name: "Solarized", note: "https://github.com/altercation/solarized. The Solarized Light color theme is derived from its palette, with darker text.", text: "solarized.txt"},
	{part: partWeb, name: "Pele", with: "ondine", note: "https://github.com/obsidianmd/pele. Ondine contains code ported from it.", text: "pele.txt"},
	{part: partWeb, name: "qss", with: "@tanstack/router-core", note: "https://github.com/lukeed/qss. TanStack Router contains code from it.", text: "qss.txt"},
	{part: partWeb, name: "aria-hidden", with: "@base-ui/react", note: "https://github.com/theKashey/aria-hidden. Base UI contains modified code from it.", text: "aria-hidden.txt"},
	{part: partWeb, name: "React Spectrum", with: "@base-ui/react", note: "https://github.com/adobe/react-spectrum. Base UI contains modified code from it.", text: "react-spectrum.txt"},
	{part: partWeb, name: "esbuild", with: "rolldown", note: "https://github.com/evanw/esbuild. Rolldown's runtime helpers are derived from it.", text: "esbuild.txt"},
}

func copiedComponents(root string, parts []string, present []component) ([]component, error) {
	var components []component
	for _, work := range copiedWorks {
		if !slices.Contains(parts, work.part) {
			continue
		}
		if work.with != "" && !slices.ContainsFunc(present, func(c component) bool { return c.Part == work.part && c.Name == work.with }) {
			return nil, fmt.Errorf("%s is listed for %s, which is no longer shipped; remove it from tools/notices/copied.go", work.name, work.with)
		}
		var body []byte
		var err error
		if work.file != "" {
			body, err = os.ReadFile(filepath.Join(root, work.file))
		} else {
			body, err = texts.ReadFile("texts/" + work.text)
		}
		if err != nil {
			return nil, err
		}
		components = append(components, component{Part: work.part, Name: work.name, Note: work.note, Texts: []text{{Body: string(body)}}})
	}
	return components, nil
}
