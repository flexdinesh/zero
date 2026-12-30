package main

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// allowed are the licences Zero may ship, all permissive. Adding one is a
// decision: read its terms first.
var allowed = []string{"Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MIT", "OFL-1.1", "SunPro", "Unlicense"}

// component is one piece of third-party software in an artifact.
type component struct {
	Part    string
	Name    string
	Version string
	// Declared is the SPDX expression package metadata states, "" for none.
	Declared string
	// Note says what was used, for work copied or adapted by hand.
	Note  string
	Texts []text
}

// text is a licence text or, with Notice set, an upstream notice that need
// not hold a licence.
type text struct {
	Body   string
	Notice bool
}

func (c component) String() string { return strings.TrimSpace(c.Name + " " + c.Version) }

// licenses are the SPDX identifiers of the component's texts.
func (c component) licenses() []string {
	var ids []string
	for _, t := range c.Texts {
		ids = append(ids, detect(t.Body)...)
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	return slices.DeleteFunc(ids, func(id string) bool { return id == unshipped[c.Name] })
}

// signature recognizes a licence by phrases its text cannot lack. Unknown
// texts stay unknown: nothing is guessed.
type signature struct {
	id      string
	all     []string
	without []string
}

var signatures = []signature{
	{id: "Apache-2.0", all: []string{"apache license version 2.0, january 2004"}},
	{id: "Apache-2.0", all: []string{"licensed under the apache license, version 2.0"}},
	{id: "MIT", all: []string{"permission is hereby granted, free of charge, to any person obtaining a copy", "above copyright notice and this permission notice shall be included"}},
	{id: "BSD-4-Clause", all: []string{"redistribution and use in source and binary forms", "all advertising materials mentioning features"}},
	{id: "BSD-3-Clause", all: []string{"redistribution and use in source and binary forms", "endorse or promote products"}},
	{id: "BSD-2-Clause", all: []string{"redistribution and use in source and binary forms"}, without: []string{"endorse or promote products", "all advertising materials"}},
	{id: "ISC", all: []string{"distribute this software for any purpose with or without fee is hereby granted, provided that"}},
	{id: "OFL-1.1", all: []string{"sil open font license version 1.1"}},
	{id: "SunPro", all: []string{"permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved"}},
	{id: "Unlicense", all: []string{"this is free and unencumbered software released into the public domain"}},
	{id: "CC-BY-4.0", all: []string{"creative commons attribution 4.0 international"}},
	{id: "CC-BY-SA-4.0", all: []string{"creative commons attribution-sharealike"}},
	{id: "CC-BY-NC-4.0", all: []string{"creative commons attribution-noncommercial"}},
	{id: "MPL-2.0", all: []string{"mozilla public license version 2.0"}},
	{id: "MPL-2.0", all: []string{"mozilla public license, v. 2.0"}},
	{id: "EPL", all: []string{"eclipse public license"}},
	{id: "AGPL", all: []string{"gnu affero general public license"}},
	{id: "LGPL", all: []string{"gnu lesser general public license"}},
	{id: "LGPL", all: []string{"gnu library general public license"}},
	{id: "GPL", all: []string{"gnu general public license"}},
	{id: "SSPL-1.0", all: []string{"server side public license"}},
	{id: "BUSL-1.1", all: []string{"business source license"}},
}

var decoration = regexp.MustCompile(`(?m)^[\s/*#>;-]+`)

// normalize drops comment markers, case, and line breaks, so a phrase matches
// however its text is wrapped.
func normalize(body string) string {
	return strings.Join(strings.Fields(strings.ToLower(decoration.ReplaceAllString(body, " "))), " ")
}

func detect(body string) []string {
	plain := normalize(body)
	contains := func(phrase string) bool { return strings.Contains(plain, phrase) }
	var ids []string
	for _, s := range signatures {
		if slices.ContainsFunc(s.all, func(p string) bool { return !contains(p) }) || slices.ContainsFunc(s.without, contains) {
			continue
		}
		if !slices.Contains(ids, s.id) {
			ids = append(ids, s.id)
		}
	}
	return ids
}

// declaredIDs are the identifiers in an SPDX expression, in the allowlist's
// spelling. Every one must be allowed, alternatives included.
func declaredIDs(expression string) []string {
	var ids []string
	for _, id := range strings.FieldsFunc(expression, func(r rune) bool { return strings.ContainsRune(" ()\t", r) }) {
		if id == "OR" || id == "AND" || id == "WITH" {
			continue
		}
		if at := slices.IndexFunc(allowed, func(a string) bool { return strings.EqualFold(a, id) }); at >= 0 {
			id = allowed[at]
		}
		ids = append(ids, id)
	}
	return ids
}

// check reports every problem at once.
func check(components []component) error {
	var problems []error
	report := func(c component, format string, args ...any) {
		problems = append(problems, fmt.Errorf("  %s (%s): %s", c, c.Part, fmt.Sprintf(format, args...)))
	}
	for _, c := range components {
		licensed := false
		for _, t := range c.Texts {
			ids := detect(t.Body)
			switch {
			case t.Notice:
			case len(ids) == 0:
				report(c, "a license text is not one this tool knows; add its signature if its terms allow shipping it")
			default:
				licensed = true
			}
		}
		if !licensed {
			report(c, "no license text found; add one under tools/notices/texts")
		}
		found := c.licenses()
		for _, id := range found {
			if !slices.Contains(allowed, id) {
				report(c, "license %s is not allowed", id)
			}
		}
		for _, id := range declaredIDs(c.Declared) {
			if !slices.Contains(allowed, id) {
				report(c, "declared license %s is not allowed", id)
			} else if licensed && !slices.Contains(found, id) {
				report(c, "declares %s, but its texts are %s", id, strings.Join(found, ", "))
			}
		}
	}
	return errors.Join(problems...)
}
