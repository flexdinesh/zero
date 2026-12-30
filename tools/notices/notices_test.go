package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const (
	mit = `MIT License

Copyright (c) 2026 Example

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
`
	bsd2 = `Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:
`
	gpl = "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n"
)

func write(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for name, content := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestDetect(t *testing.T) {
	for name, test := range map[string]struct {
		body string
		want []string
	}{
		"MIT":                      {mit, []string{"MIT"}},
		"rewrapped in a comment":   {"/*\n * " + strings.ReplaceAll(mit, "\n", "\n * ") + "\n */", []string{"MIT"}},
		"BSD-2-Clause":             {bsd2, []string{"BSD-2-Clause"}},
		"BSD-3-Clause":             {bsd2 + "may not be used to endorse or promote products derived from it", []string{"BSD-3-Clause"}},
		"two licenses":             {mit + "\n---\n" + bsd2, []string{"MIT", "BSD-2-Clause"}},
		"a license it cannot ship": {gpl, []string{"GPL"}},
		"MPL notice":               {"This Source Code Form is subject to the terms of the Mozilla Public\nLicense, v. 2.0.", []string{"MPL-2.0"}},
		"unknown":                  {"Ask the author before using this.", nil},
	} {
		t.Run(name, func(t *testing.T) {
			if got := detect(test.body); !slices.Equal(got, test.want) {
				t.Fatalf("detected %v, want %v", got, test.want)
			}
		})
	}
}

func TestCheckFailsClosed(t *testing.T) {
	good := component{Part: partWeb, Name: "good", Version: "1.0.0", Declared: "mit", Texts: []text{{Body: mit}}}
	if err := check([]component{good}); err != nil {
		t.Fatal(err)
	}
	for name, test := range map[string]struct {
		component component
		want      string
	}{
		"no text":              {component{Name: "bare", Declared: "MIT"}, "no license text found"},
		"only a notice":        {component{Name: "bare", Texts: []text{{Body: "Copyright Example", Notice: true}}}, "no license text found"},
		"unknown text":         {component{Name: "odd", Texts: []text{{Body: mit}, {Body: "Ask first."}}}, "not one this tool knows"},
		"license not allowed":  {component{Name: "copyleft", Texts: []text{{Body: gpl}}}, "license GPL is not allowed"},
		"a second one":         {component{Name: "mixed", Texts: []text{{Body: mit + gpl}}}, "license GPL is not allowed"},
		"declared not allowed": {component{Name: "declared", Declared: "(MIT OR GPL-3.0-only)", Texts: []text{{Body: mit}}}, "declared license GPL-3.0-only is not allowed"},
		"text disagrees":       {component{Name: "liar", Declared: "ISC", Texts: []text{{Body: mit}}}, "declares ISC, but its texts are MIT"},
	} {
		t.Run(name, func(t *testing.T) {
			err := check([]component{good, test.component})
			if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("error %v, want %q", err, test.want)
			}
		})
	}
}

// module is a fixture module's linked package with one source file.
func module(path, dir, packageDir string) goPackage {
	p := goPackage{ImportPath: path, Dir: packageDir}
	p.Module = &struct {
		Path    string
		Version string
		Dir     string
	}{path, "v1.0.0", dir}
	return p
}

func TestLinkedComponentsReadLicensesBesideLinkedCode(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{
		"dep/LICENSE":         mit,
		"dep/NOTICE":          "Copyright Example",
		"dep/used/used.go":    "package used\n\n// Copyright 2014 Someone Else\n//\n// " + strings.ReplaceAll(bsd2, "\n", "\n// ") + "\n\n// unrelated comment\nvar X int\n",
		"dep/used/LICENSE":    "Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the notice stays.",
		"dep/unused/COPYING":  gpl,
		"go/LICENSE":          mit,
		"go/fmt/fmt.go":       "package fmt",
		"own/internal/own.go": "package own",
	})
	dep := module("example.com/dep", filepath.Join(root, "dep"), filepath.Join(root, "dep/used"))
	own := module(ownModules, filepath.Join(root, "own"), filepath.Join(root, "own/internal"))
	standard := goPackage{ImportPath: "fmt", Dir: filepath.Join(root, "go/fmt"), Standard: true}
	components, err := linkedComponents(partZero, goModule{standardLibrary, "go1.26", filepath.Join(root, "go")},
		map[string]goPackage{"a": dep, "b": own, "c": standard},
		map[string]bool{filepath.Join(root, "dep/used/used.go"): true, filepath.Join(root, "go/fmt/fmt.go"): true})
	if err != nil {
		t.Fatal(err)
	}
	if err := check(components); err != nil {
		t.Fatal(err)
	}
	slices.SortFunc(components, func(a, b component) int { return strings.Compare(a.Name, b.Name) })
	if len(components) != 2 || components[0].Name != standardLibrary || components[1].Name != "example.com/dep" {
		t.Fatalf("components %v", components)
	}
	if got := components[1].licenses(); !slices.Equal(got, []string{"BSD-2-Clause", "ISC", "MIT"}) {
		t.Fatalf("licenses %v", got)
	}
	document := string(render(components))
	for _, want := range []string{"Copyright Example\n", "Copyright 2014 Someone Else\n\nRedistribution"} {
		if !strings.Contains(document, want) {
			t.Fatalf("notices lack %q:\n%s", want, document)
		}
	}
	if strings.Contains(document, "unrelated comment") {
		t.Fatal("notices hold a comment that grants nothing")
	}
}

func TestLinkedFileUnderAnotherLicenseFails(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{"LICENSE": mit, "a.go": "// SPDX-License-Identifier: MPL-2.0\n\npackage a\n"})
	_, err := linkedComponents(partZero, goModule{}, map[string]goPackage{"a": module("example.com/a", root, root)},
		map[string]bool{filepath.Join(root, "a.go"): true})
	if err == nil || !strings.Contains(err.Error(), "a.go is licensed MPL-2.0, which is not allowed") {
		t.Fatalf("error %v", err)
	}
}

func TestWebComponents(t *testing.T) {
	read := func(manifest string) ([]component, error) {
		root := t.TempDir()
		write(t, root, map[string]string{"packages.json": manifest})
		return webComponents(filepath.Join(root, "packages.json"))
	}
	components, err := read(`[
		{"name":"vite","version":"8.0.0","license":"MIT","files":[{"name":"LICENSE.md","text":"MIT\n# Licenses of bundled dependencies\nGNU General Public License"}]},
		{"name":"lru_map","version":"0.4.1","license":"MIT","files":[]}]`)
	if err != nil {
		t.Fatal(err)
	}
	if got := components[0].Texts[0].Body; got != "MIT\n" {
		t.Fatalf("vite's text %q covers more than its helpers", got)
	}
	if err := check(components[1:]); err != nil {
		t.Fatalf("a text from tools/notices/texts was not used: %v", err)
	}
	for name, test := range map[string]struct{ manifest, want string }{
		"empty":      {`[]`, "lists no packages"},
		"undeclared": {`[{"name":"x","version":"1.0.0","files":[]}]`, "x 1.0.0 declares no license"},
		"moved text": {`[{"name":"vite","version":"9.0.0","license":"MIT","files":[{"name":"LICENSE.md","text":"MIT"}]}]`, "no longer has"},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := read(test.manifest); err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("error %v, want %q", err, test.want)
			}
		})
	}
}

func TestCopiedWorkNeedsTheComponentThatBringsIt(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{"apps/zero/internal/web/vendor/PX0-LICENSE.txt": mit})
	var present []component
	for _, work := range copiedWorks {
		if work.with != "" {
			present = append(present, component{Part: work.part, Name: work.with})
		}
	}
	components, err := copiedComponents(root, []string{partZero, partWeb}, present)
	if err != nil {
		t.Fatal(err)
	}
	if err := check(components); err != nil {
		t.Fatal(err)
	}
	if _, err := copiedComponents(root, []string{partWeb}, nil); err == nil || !strings.Contains(err.Error(), "no longer shipped") {
		t.Fatalf("error %v", err)
	}
}

func TestRenderIsDeterministicAndPrintsEachTextOnce(t *testing.T) {
	components := []component{
		{Part: partWeb, Name: "b", Version: "2", Texts: []text{{Body: strings.ReplaceAll(mit, "\n", "\r\n")}}},
		{Part: partWeb, Name: "a", Version: "1", Texts: []text{{Body: mit + "\n"}}},
		{Part: partZero, Name: "copied", Note: "https://example.com", Texts: []text{{Body: bsd2}}},
	}
	first := render(components)
	slices.Reverse(components)
	if string(first) != string(render(components)) {
		t.Fatal("the order components are found in changes the notices")
	}
	for _, want := range []string{"- a 1: MIT [1]\n- b 2: MIT [1]\n", "- copied: BSD-2-Clause [2]\n  https://example.com\n", "[1] a 1, b 2\n"} {
		if !strings.Contains(string(first), want) {
			t.Fatalf("notices lack %q:\n%s", want, first)
		}
	}
	if strings.Count(string(first), "Permission is hereby granted") != 1 {
		t.Fatal("the same text is printed twice")
	}
}
