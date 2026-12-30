package main

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
)

// bundledPackage is one entry apps/web/bundled-packages.ts writes from
// Vite's module graph.
type bundledPackage struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	License string `json:"license"`
	Files   []struct {
		Name string `json:"name"`
		Text string `json:"text"`
	} `json:"files"`
}

func webComponents(manifest string) ([]component, error) {
	content, err := os.ReadFile(manifest)
	if err != nil {
		return nil, fmt.Errorf("read the web bundle's packages (run pnpm build:web first): %w", err)
	}
	var packages []bundledPackage
	if err := json.Unmarshal(content, &packages); err != nil {
		return nil, fmt.Errorf("read %s: %w", manifest, err)
	}
	if len(packages) == 0 {
		return nil, fmt.Errorf("%s lists no packages", manifest)
	}
	var components []component
	for _, p := range packages {
		c := component{Part: partWeb, Name: p.Name, Version: p.Version, Declared: p.License}
		if c.Declared == "" {
			return nil, fmt.Errorf("%s declares no license", c)
		}
		rule := npmLicenseFiles[p.Name]
		for _, file := range p.Files {
			if rule.only != nil && !slices.Contains(rule.only, file.Name) {
				continue
			}
			body := file.Text
			if rule.until != "" {
				kept, _, found := strings.Cut(body, rule.until)
				if !found {
					return nil, fmt.Errorf("%s: %s no longer has %q", c, file.Name, rule.until)
				}
				body = kept
			}
			c.Texts = append(c.Texts, text{Body: body, Notice: isNotice(file.Name)})
		}
		if rule.text != "" {
			body, err := texts.ReadFile("texts/" + rule.text)
			if err != nil {
				return nil, err
			}
			c.Texts = append(c.Texts, text{Body: string(body)})
		}
		components = append(components, c)
	}
	return components, nil
}
