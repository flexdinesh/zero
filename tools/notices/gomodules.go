package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
)

// releasePlatforms are what scripts/release/build.sh builds.
var releasePlatforms = [][2]string{{"linux", "amd64"}, {"linux", "arm64"}, {"darwin", "amd64"}, {"darwin", "arm64"}}

// goPackage is what `go list -json` reports of a linked package.
type goPackage struct {
	ImportPath string
	Dir        string
	Standard   bool
	GoFiles    []string
	SFiles     []string
	Module     *struct {
		Path    string
		Version string
		Dir     string
	}
}

// ownModules are Zero's, under its own licence.
const ownModules = "github.com/flexdinesh/zero"

// goComponents are the modules linked into the main package in dir on any
// release platform, and the Go standard library and runtime.
func goComponents(part, dir string, env []string) ([]component, error) {
	version, err := goCommand(dir, env, "env", "GOVERSION")
	if err != nil {
		return nil, err
	}
	goroot, err := goCommand(dir, env, "env", "GOROOT")
	if err != nil {
		return nil, err
	}
	packages := map[string]goPackage{}
	files := map[string]bool{}
	outputs := make([][]byte, len(releasePlatforms))
	failures := make([]error, len(releasePlatforms))
	var wait sync.WaitGroup
	for i, platform := range releasePlatforms {
		wait.Go(func() {
			outputs[i], failures[i] = goCommand(dir, slices.Concat(env, []string{"CGO_ENABLED=0", "GOOS=" + platform[0], "GOARCH=" + platform[1]}),
				"list", "-deps", "-json=ImportPath,Dir,Standard,GoFiles,SFiles,Module", ".")
		})
	}
	wait.Wait()
	if err := errors.Join(failures...); err != nil {
		return nil, err
	}
	for _, output := range outputs {
		decoder := json.NewDecoder(bytes.NewReader(output))
		for {
			var p goPackage
			if err := decoder.Decode(&p); errors.Is(err, io.EOF) {
				break
			} else if err != nil {
				return nil, fmt.Errorf("read go list: %w", err)
			}
			packages[p.ImportPath] = p
			for _, name := range slices.Concat(p.GoFiles, p.SFiles) {
				files[filepath.Join(p.Dir, name)] = true
			}
		}
	}
	return linkedComponents(part, goModule{
		name:    standardLibrary,
		version: strings.TrimSpace(string(version)),
		dir:     strings.TrimSpace(string(goroot)),
	}, packages, files)
}

type goModule struct{ name, version, dir string }

// linkedComponents reads the licences of the modules packages belong to.
// Texts come from the files beside each linked package, up to its module's
// root, and from the linked source files' own comments.
func linkedComponents(part string, standard goModule, packages map[string]goPackage, files map[string]bool) ([]component, error) {
	modules := map[goModule]map[string]bool{}
	for _, p := range packages {
		module := standard
		if !p.Standard {
			if p.Module == nil {
				return nil, fmt.Errorf("%s belongs to no module", p.ImportPath)
			}
			if p.Module.Path == ownModules || strings.HasPrefix(p.Module.Path, ownModules+"/") {
				continue
			}
			module = goModule{p.Module.Path, p.Module.Version, p.Module.Dir}
		}
		if modules[module] == nil {
			modules[module] = map[string]bool{}
		}
		modules[module][p.Dir] = true
	}
	var components []component
	for module, dirs := range modules {
		texts, err := moduleTexts(module, dirs)
		if err != nil {
			return nil, err
		}
		for _, file := range sortedKeys(files) {
			if !dirs[filepath.Dir(file)] {
				continue
			}
			found, err := sourceNotices(file)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", module.name, err)
			}
			texts = append(texts, found...)
		}
		components = append(components, component{Part: part, Name: module.name, Version: module.version, Texts: texts})
	}
	return components, nil
}

var licenseFile = regexp.MustCompile(`(?i)licen[cs]e|copying|notice`)

func moduleTexts(module goModule, packageDirs map[string]bool) ([]text, error) {
	dirs := map[string]bool{module.dir: true}
	for dir := range packageDirs {
		for ; dir != module.dir && strings.HasPrefix(dir, module.dir+string(filepath.Separator)); dir = filepath.Dir(dir) {
			dirs[dir] = true
		}
	}
	var texts []text
	only := goLicenseFiles[module.name]
	for _, dir := range sortedKeys(dirs) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			name := entry.Name()
			if !entry.Type().IsRegular() || !licenseFile.MatchString(name) || slices.Contains([]string{".go", ".s"}, filepath.Ext(name)) {
				continue
			}
			relative, err := filepath.Rel(module.dir, filepath.Join(dir, name))
			if err != nil {
				return nil, err
			}
			if only != nil && !slices.Contains(only, filepath.ToSlash(relative)) {
				continue
			}
			body, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				return nil, err
			}
			texts = append(texts, text{Body: string(body), Notice: isNotice(name)})
		}
	}
	return texts, nil
}

func isNotice(name string) bool { return strings.Contains(strings.ToLower(name), "notice") }

var (
	spdxLine = regexp.MustCompile(`(?m)^[\s/*#]*SPDX-License-Identifier:[ \t]*([^\n*]+)`)
	grant    = regexp.MustCompile(`(?i)permission is hereby granted|permission to use, copy, modify|redistribution and use in source`)
	comment  = regexp.MustCompile(`(?m)(?:^[ \t]*//.*\n?)+|/\*(?s:.*?)\*/`)
	marker   = regexp.MustCompile(`(?m)^[ \t]*(?://|/\*+|\*+/|\*)[ \t]?`)
)

// sourceNotices are the licences a linked source file states in its comments:
// code its module took from elsewhere often names its terms only there. A
// file whose SPDX identifier is not allowed fails, whatever else its module
// is licensed under.
func sourceNotices(file string) ([]text, error) {
	content, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	for _, match := range spdxLine.FindAllSubmatch(content, -1) {
		for _, id := range declaredIDs(string(match[1])) {
			if !slices.Contains(allowed, id) {
				return nil, fmt.Errorf("%s is licensed %s, which is not allowed", file, id)
			}
		}
	}
	if !grant.Match(content) {
		return nil, nil
	}
	var texts []text
	for _, block := range comment.FindAllString(string(content), -1) {
		if grant.MatchString(block) {
			block = strings.TrimSuffix(strings.TrimSpace(block), "*/")
			texts = append(texts, text{Body: marker.ReplaceAllString(block, "")})
		}
	}
	return texts, nil
}

func goCommand(dir string, env []string, args ...string) ([]byte, error) {
	command := exec.Command("go", args...)
	command.Dir = dir
	command.Env = append(os.Environ(), env...)
	var stderr bytes.Buffer
	command.Stderr = &stderr
	output, err := command.Output()
	if err != nil {
		return nil, fmt.Errorf("go %s in %s: %w\n%s(the CLI needs its web app first: pnpm build:web)", strings.Join(args, " "), dir, err, stderr.String())
	}
	return output, nil
}
