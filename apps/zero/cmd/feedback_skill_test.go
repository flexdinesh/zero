package cmd

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/flexdinesh/zero/pkg/contract"
)

// The zero-feedback skill teaches agents to read `zero feedback show`. Its
// sample output must be the CLI's pinned output, and it must name every
// line label the CLI can print, so it cannot drift from the CLI.

func readSkill(t *testing.T) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "skills", "zero-feedback", "SKILL.md"))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// outputBlocks is the content of every fenced block in markdown with no info
// string: the skill's sample output. Command blocks name their language.
func outputBlocks(markdown string) []string {
	blocks := []string{}
	lines := strings.Split(markdown, "\n")
	for i := 0; i < len(lines); i++ {
		fence := leadingRun(lines[i], '`')
		if fence < 3 {
			continue
		}
		info := strings.TrimSpace(lines[i][fence:])
		end := i + 1
		for end < len(lines) && !(leadingRun(lines[end], '`') >= fence && strings.TrimSpace(strings.TrimLeft(lines[end], "`")) == "") {
			end++
		}
		if info == "" {
			blocks = append(blocks, strings.Join(lines[i+1:end], "\n"))
		}
		i = end
	}
	return blocks
}

func leadingRun(line string, char byte) int {
	n := 0
	for n < len(line) && line[n] == char {
		n++
	}
	return n
}

// containsLines reports whether block is a run of whole consecutive lines of
// text.
func containsLines(text, block string) bool {
	return strings.HasPrefix(text, block+"\n") || strings.Contains(text, "\n"+block+"\n")
}

func TestFeedbackSkillSamplesAreTheCLIsOutput(t *testing.T) {
	skill := readSkill(t)
	fixtures := map[string]string{}
	for _, name := range []string{"markdown.md", filepath.Join("visual", "show.md")} {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "testdata", "feedback", name))
		if err != nil {
			t.Fatal(err)
		}
		fixtures[name] = string(data)
	}
	blocks := outputBlocks(skill)
	if len(blocks) == 0 {
		t.Fatal("skills/zero-feedback/SKILL.md has no sample output blocks")
	}
	for _, block := range blocks {
		found := false
		for _, fixture := range fixtures {
			found = found || containsLines(fixture, block)
		}
		if !found {
			t.Errorf("SKILL.md sample is not consecutive lines of testdata/feedback/markdown.md or visual/show.md; copy it from them:\n%s", block)
		}
	}
}

// labelLine is a line `zero feedback show` prints as `Label: value`.
var labelLine = regexp.MustCompile("^([A-Z][A-Za-z ()']*): ")

func TestFeedbackSkillNamesEveryLabelTheCLIPrints(t *testing.T) {
	var stored contract.Feedback
	if err := json.Unmarshal(readVisualFixture(t, "feedback.json"), &stored); err != nil {
		t.Fatal(err)
	}
	index := slices.IndexFunc(stored.Threads, func(thread contract.FeedbackThread) bool {
		return thread.Visual != nil && thread.Visual.Page != nil && thread.Visual.Element != nil
	})
	if index < 0 {
		t.Fatal("visual feedback.json has no page capture with an element")
	}
	// Every field the page can give, filled, so a field that gains a line
	// is checked without changing this test.
	full := stored.Threads[index]
	visual := *full.Visual
	page, element := *visual.Page, *visual.Element
	fillZero(reflect.ValueOf(&page).Elem())
	fillZero(reflect.ValueOf(&element).Elem())
	page.Localhost = contract.FeedbackLocalhostProject
	visual.Page, visual.Element = &page, &element
	full.Visual = &visual
	// A reply with an image prints its own line (decision 0197).
	reply := contract.FeedbackMessage{Number: len(full.Messages) + 1, Author: contract.FeedbackAuthorAgent, Body: "Fixed.", CreatedAt: "2026-11-20T09:00:00Z"}
	fillZero(reflect.ValueOf(&reply).Elem())
	reply.Status = ""
	if reply.Image == nil {
		t.Fatal("FeedbackMessage has no image to fill")
	}
	reply.Image.Available = true
	full.Messages = append(slices.Clone(full.Messages), reply)
	// Source prints on its own line only without a component.
	sourceOnly := full
	sourceVisual := visual
	sourceElement := element
	sourceElement.Component = ""
	sourceVisual.Element = &sourceElement
	sourceOnly.Visual = &sourceVisual
	threads := []contract.FeedbackThread{full, sourceOnly}
	output := feedbackMarkdown("", stored, threads, true) + nothingYet(cliName(""), stored.ID, time.Minute)

	labels := map[string]bool{}
	for line := range strings.SplitSeq(output, "\n") {
		if match := labelLine.FindStringSubmatch(line); match != nil {
			labels[match[1]] = true
		}
	}
	skill := readSkill(t)
	for label := range labels {
		if !strings.Contains(skill, "`"+label) {
			t.Errorf("skills/zero-feedback/SKILL.md does not explain the %q line `zero feedback show` prints; name it in a code span", label)
		}
	}
	for _, want := range []string{"Reply", "Page", "Localhost", "Region", "Path", "Component", "Source", "Selected text", "Code at", "Screenshot", "Image", "Nothing yet"} {
		if !labels[want] {
			t.Errorf("rendered labels %v lack %q; the label scan is broken", labels, want)
		}
	}
}

// fillZero sets every zero string, slice, and pointer field of a struct to a
// value, so each optional fact prints.
func fillZero(value reflect.Value) {
	for i := range value.NumField() {
		field := value.Field(i)
		if !field.IsZero() {
			continue
		}
		switch field.Kind() {
		case reflect.String:
			field.SetString("x")
		case reflect.Slice:
			item := reflect.New(field.Type().Elem()).Elem()
			if item.Kind() == reflect.Struct {
				fillZero(item)
			}
			field.Set(reflect.Append(field, item))
		case reflect.Pointer:
			item := reflect.New(field.Type().Elem())
			if item.Elem().Kind() == reflect.Struct {
				fillZero(item.Elem())
			}
			field.Set(item)
		}
	}
}
