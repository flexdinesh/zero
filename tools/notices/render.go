package main

import (
	"bytes"
	"cmp"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// partTitles order the document's contents.
var partTitles = []struct{ part, title string }{
	{partZero, "The zero command"},
	{partWeb, "The web app, embedded in the zero command"},
	{partDesktop, "The Zero desktop app, which also contains the zero command"},
}

const rule = "================================================================================\n"

// render writes the notices: every component by part, then each distinct text
// once. The same components always give the same bytes.
func render(components []component) []byte {
	components = slices.Clone(components)
	slices.SortFunc(components, func(a, b component) int {
		return cmp.Or(strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)), strings.Compare(a.Version, b.Version), strings.Compare(a.Part, b.Part))
	})
	// Texts are numbered in the order the components name them.
	numbers := map[string]int{}
	var bodies []string
	users := map[string][]string{}
	for _, c := range components {
		for _, t := range c.Texts {
			body := tidy(t.Body)
			if numbers[body] == 0 {
				bodies = append(bodies, body)
				numbers[body] = len(bodies)
			}
			if !slices.Contains(users[body], c.String()) {
				users[body] = append(users[body], c.String())
			}
		}
	}

	var out bytes.Buffer
	out.WriteString("Third-party notices for Zero\n\nZero contains the third-party software listed here. Each entry names its\nlicenses and the numbered texts below that apply to it.\n")
	for _, section := range partTitles {
		first := true
		for _, c := range components {
			if c.Part != section.part {
				continue
			}
			if first {
				fmt.Fprintf(&out, "\n%s\n\n", section.title)
				first = false
			}
			var refs []string
			for _, t := range c.Texts {
				if ref := fmt.Sprint(numbers[tidy(t.Body)]); !slices.Contains(refs, ref) {
					refs = append(refs, ref)
				}
			}
			fmt.Fprintf(&out, "- %s: %s [%s]\n", c, strings.Join(c.licenses(), ", "), strings.Join(refs, ", "))
			if c.Note != "" {
				fmt.Fprintf(&out, "  %s\n", c.Note)
			}
		}
	}
	for i, body := range bodies {
		fmt.Fprintf(&out, "\n%s[%d] %s\n%s\n%s", rule, i+1, strings.Join(users[body], ", "), rule, body)
	}
	return out.Bytes()
}

// tidy makes texts that differ only in line endings, trailing space, and
// surrounding blank lines one text.
func tidy(body string) string {
	lines := strings.Split(strings.ReplaceAll(strings.TrimPrefix(body, "\ufeff"), "\r\n", "\n"), "\n")
	for i, line := range lines {
		lines[i] = strings.TrimRight(line, " \t")
	}
	return strings.Trim(strings.Join(lines, "\n"), "\n") + "\n"
}

func sortedKeys[V any](m map[string]V) []string { return slices.Sorted(maps.Keys(m)) }
