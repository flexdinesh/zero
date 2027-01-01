package web

import (
	"bytes"
	"encoding/json"
	"errors"
	"github.com/flexdinesh/zero/pkg/contract"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/pkg/buildidentity"
)

func TestShellIdentifiesBrowserStorage(t *testing.T) {
	old := buildidentity.Channel
	t.Cleanup(func() { buildidentity.Channel = old })
	for _, tc := range []struct{ channel, identity string }{{"", "zero"}, {"dev", "zero-dev"}} {
		buildidentity.Channel = tc.channel
		response := request(t, newTestApp(t, t.TempDir()), "/")
		assertContains(t, response.Body.String(), `data-install="`+tc.identity+`"`)
	}
}

// Stable and dev never share a tab icon or a first title (decision 0225).
func TestIconsFollowTheInstall(t *testing.T) {
	old := buildidentity.Channel
	t.Cleanup(func() { buildidentity.Channel = old })
	link := regexp.MustCompile(`href="(/assets/icons/[^"]+)"`)
	favicons := map[string]bool{}
	for _, tc := range []struct{ channel, identity, title string }{{"", "zero", "Zero"}, {"dev", "zero-dev", "Zero Dev"}} {
		buildidentity.Channel = tc.channel
		app := newTestApp(t, t.TempDir())
		shell := request(t, app, "/").Body.String()
		assertContains(t, shell, "<title>"+tc.title+"</title>")
		links := link.FindAllStringSubmatch(shell, -1)
		if len(links) != 4 {
			t.Fatalf("%s: %d icon links, want 4", tc.identity, len(links))
		}
		types := map[string]string{".ico": "image/x-icon", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json"}
		for _, match := range links {
			if !strings.HasPrefix(match[1], "/assets/icons/"+tc.identity+"/") {
				t.Errorf("%s links %s", tc.identity, match[1])
			}
			response := request(t, app, match[1])
			if want := types[filepath.Ext(match[1])]; response.Code != http.StatusOK || response.Header().Get("Content-Type") != want {
				t.Errorf("%s = %d %q, want 200 %q", match[1], response.Code, response.Header().Get("Content-Type"), want)
			}
		}
		favicon := request(t, app, "/favicon.ico")
		if favicon.Code != http.StatusOK || !strings.HasPrefix(favicon.Body.String(), "\x00\x00\x01\x00") {
			t.Errorf("%s /favicon.ico = %d", tc.identity, favicon.Code)
		}
		favicons[favicon.Body.String()] = true
		if missing := request(t, app, "/assets/icons/none.png"); missing.Code != http.StatusNotFound {
			t.Errorf("missing icon = %d, want 404", missing.Code)
		}
	}
	if len(favicons) != 2 {
		t.Error("stable and dev serve the same /favicon.ico")
	}
}

func TestAppServesSharedMarkdownFixtures(t *testing.T) {
	root := filepath.Join("..", "..", "..", "..", "testdata", "markdown")
	app := newTestApp(t, root)

	landing, landingData := requestPageData(t, app, "/api/page?project=.")
	if landing.Code != http.StatusOK {
		t.Fatalf("landing status = %d, want %d", landing.Code, http.StatusOK)
	}
	if got, want := landingData.RootName, "markdown"; got != want {
		t.Fatalf("root name = %q, want %q", got, want)
	}
	treeResponse, tree := requestTreeData(t, app, "/api/tree?project=.")
	if got, want := tree.FileCount, 27; got != want {
		t.Fatalf("file count = %d, want %d", got, want)
	}
	assertContains(t, treeResponse.Body.String(), "README.md", "code-blocks.md", "getting-started.md", "images.md", "api.markdown", "search.md", "notes.txt", "main.go", "Dockerfile", "zero.toml", "sample.bin", "preview.png")
	for _, excluded := range []string{"vendor", "ignored.md"} {
		if strings.Contains(treeResponse.Body.String(), excluded) {
			t.Errorf("landing includes excluded fixture %q", excluded)
		}
	}

	guide, guideData := requestPageData(t, app, "/api/page?project=.&path=guides%2Fgetting-started.md")
	if guide.Code != http.StatusOK {
		t.Fatalf("guide status = %d, want %d", guide.Code, http.StatusOK)
	}
	assertContains(t, guideData.Content,
		"<h1>Getting started</h1>",
		"<table>",
		`<pre><code class="language-sh">zero testdata/markdown`,
		`href="/view?project=.&amp;path=reference%2Ftopics%2Fsearch.md"`,
	)
	if guideData.FileSize == 0 {
		t.Fatal("guide file size is zero")
	}

	codeBlocks, codeBlocksData := requestPageData(t, app, "/api/page?project=.&path=guides%2Fcode-blocks.md")
	if codeBlocks.Code != http.StatusOK {
		t.Fatalf("code blocks status = %d, want %d", codeBlocks.Code, http.StatusOK)
	}
	assertContains(t, codeBlocksData.Content,
		`<pre><code class="language-json">`,
		`<pre><code class="language-bash">`,
		`<pre><code class="language-shell">`,
		`<pre><code class="language-custom-format">unknown &lt;syntax&gt; remains safely escaped`,
		`<pre><code>plain text still supports copying`,
	)

	diagrams, diagramsData := requestPageData(t, app, "/api/page?project=.&path=guides%2Fdiagrams.md")
	if diagrams.Code != http.StatusOK {
		t.Fatalf("diagrams status = %d, want %d", diagrams.Code, http.StatusOK)
	}
	assertContains(t, diagramsData.Content,
		`<pre><code class="language-mermaid">flowchart LR`,
		`GoAPI[&quot;Go API &amp; renderer&quot;]`,
		`<pre><code class="language-mermaid">sequenceDiagram`,
		`User-&gt;&gt;App: Open nested document`,
		`<pre><code class="language-mermaid">stateDiagram-v2`,
		`Source --&gt; Preview: toggle`,
		`<pre><code class="language-mermaid">gitGraph`,
		`commit id: &quot;feature&quot;`,
		`B --&gt; [broken`,
	)
	if strings.Contains(diagramsData.Content, `GoAPI["Go API & renderer"]`) {
		t.Fatal("Mermaid source was not HTML-escaped")
	}

	mermaidFile, mermaidData := requestPageData(t, app, "/api/page?project=.&path=guides%2Frequest-flow.mmd")
	if mermaidFile.Code != http.StatusOK {
		t.Fatalf("Mermaid file status = %d, want %d", mermaidFile.Code, http.StatusOK)
	}
	if mermaidData.DocumentType == nil || mermaidData.DocumentType.ID != "mermaid" || mermaidData.DocumentType.DefaultMode != "preview" {
		t.Fatalf("Mermaid file type = %+v", mermaidData.DocumentType)
	}
	assertContains(t, mermaidData.Content,
		`<pre><code class="language-mermaid">flowchart TD`,
		`Preview --&gt;|default| Diagram[Themed SVG]`,
	)
	if !strings.HasPrefix(mermaidData.Source, "flowchart TD\n    Open[Open request-flow.mmd]") {
		t.Fatalf("Mermaid source = %q", mermaidData.Source)
	}

	search := request(t, app, "/api/search-documents?project=.")
	if search.Code != http.StatusOK {
		t.Fatalf("search status = %d, want %d", search.Code, http.StatusOK)
	}
	var searchData contract.SearchDocumentsResponse
	if err := json.Unmarshal(search.Body.Bytes(), &searchData); err != nil {
		t.Fatal(err)
	}
	// Raster images and sample.bin are binary and excluded from search.
	if got, want := len(searchData.Documents), 24; got != want {
		t.Fatalf("search documents = %d, want %d", got, want)
	}
	foundSearchFixture := false
	for _, document := range searchData.Documents {
		switch document.Path {
		case "reference/topics/search.md":
			foundSearchFixture = true
			assertContains(t, document.Content, "luminous-orchid")
		case "notes.txt":
			assertContains(t, document.Content, "notes-search-token")
		case "code/main.go":
			assertContains(t, document.Content, "go-search-token")
		case "assets/sample.bin", "assets/preview.png", "assets/preview.jpg":
			t.Errorf("binary %s included in search", document.Path)
		}
	}
	if !foundSearchFixture {
		t.Fatal("nested search fixture missing from search documents")
	}
}

func TestAppServesProcessMetrics(t *testing.T) {
	app := newTestApp(t, t.TempDir())
	response := request(t, app, "/api/metrics")
	if response.Code != http.StatusOK {
		t.Fatalf("metrics status = %d, want %d", response.Code, http.StatusOK)
	}
	var metrics contract.ProcessMetrics
	decoder := json.NewDecoder(response.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&metrics); err != nil {
		t.Fatal(err)
	}
	if metrics.MemoryBytes == 0 || (metrics.MemorySource != contract.MemoryRSS && metrics.MemorySource != contract.MemoryGo) || metrics.Goroutines < 1 {
		t.Fatalf("metrics = %+v", metrics)
	}
}

func TestAppListsAndRendersMarkdown(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "docs", "Guide.MD"), "# Guide\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>alert('no')</script>\n")
	if err := os.Mkdir(filepath.Join(root, "empty"), 0o755); err != nil {
		t.Fatal(err)
	}

	app := newTestApp(t, root)
	landing, landingData := requestPageData(t, app, "/api/page?project=.")
	if landing.Code != http.StatusOK {
		t.Fatalf("landing status = %d, want %d", landing.Code, http.StatusOK)
	}
	treeResponse, tree := requestTreeData(t, app, "/api/tree?project=.")
	assertContains(t, treeResponse.Body.String(), "docs", "Guide.MD")
	// An empty folder stays in the tree: it hides nothing on disk (0206).
	if tree.Empty || landingData.HasFile || len(tree.Tree) != 2 || tree.Tree[1].Name != "empty" || tree.Tree[1].Unread {
		t.Fatalf("landing data = %#v, tree = %#v", landingData, tree)
	}

	document, documentData := requestPageData(t, app, "/api/page?project=.&path=docs%2FGuide.MD")
	if document.Code != http.StatusOK {
		t.Fatalf("document status = %d, want %d", document.Code, http.StatusOK)
	}
	body := documentData.Content
	assertContains(t, body, "<h1>Guide</h1>", "<table>", "&lt;script&gt;alert('no')&lt;/script&gt;")
	if got, want := documentData.Source, "# Guide\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>alert('no')</script>\n"; got != want {
		t.Fatalf("source = %q, want %q", got, want)
	}
	if strings.Contains(body, "<script>alert") {
		t.Fatal("raw Markdown HTML was rendered unsafely")
	}
	if got := document.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	shell := request(t, app, "/view?project=.&path=docs%2FGuide.MD")
	if got := shell.Header().Get("Content-Security-Policy"); got == "" {
		t.Fatal("Content-Security-Policy is empty")
	}
	assertContains(t, shell.Body.String(), `id="root"`, `/assets/`)
	// The shell embeds no page (decision 0192).
	if strings.Contains(shell.Body.String(), "app-data") || strings.Contains(shell.Body.String(), "<script>alert") {
		t.Fatal("shell embeds page data")
	}
}

// The browser highlights fences (decision 0029); the server sends every fence
// escaped with its declared language.
func TestAppEscapesFencesWithTheirLanguage(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "diagrams.md"), strings.Join([]string{
		"```mermaid",
		`flowchart LR`,
		`    A["<script>alert('no')</script> & text"] --> B`,
		"```",
		"",
		"```go",
		`fmt.Println("<ordinary> & code")`,
		"```",
		"",
		"```unknown-language",
		`<unknown> & code`,
		"```",
		"",
		"```",
		`<plain> & code`,
		"```",
	}, "\n"))
	app := newTestApp(t, root)
	response, data := requestPageData(t, app, "/api/page?project=.&path=diagrams.md")
	if response.Code != http.StatusOK {
		t.Fatalf("document status = %d, want %d", response.Code, http.StatusOK)
	}
	body := data.Content
	assertContains(t, body,
		"<pre><code class=\"language-mermaid\">flowchart LR\n",
		`A[&quot;&lt;script&gt;alert('no')&lt;/script&gt; &amp; text&quot;] --&gt; B`,
		`<pre><code class="language-go">fmt.Println(&quot;&lt;ordinary&gt; &amp; code&quot;)`,
		`<pre><code class="language-unknown-language">&lt;unknown&gt; &amp; code`,
		`<pre><code>&lt;plain&gt; &amp; code`,
	)
	if strings.Contains(body, "<script>alert") {
		t.Fatal("Mermaid source was rendered as raw HTML")
	}
	for _, target := range []string{"/", "/view?project=.&path=missing.md"} {
		if body := request(t, app, target).Body.String(); strings.Contains(body, "OndineMermaidDiagram") || strings.Contains(body, ".wasm") {
			t.Errorf("GET %s eagerly includes Mermaid chunk", target)
		}
	}
}

func TestSearchDocumentsReturnsPathsNamesAndOriginalSource(t *testing.T) {
	root := t.TempDir()
	source := strings.Join([]string{
		"# Install Guide",
		"Read the **setup instructions** and [reference](https://example.com).",
		"Use `zero`.",
		"```sh",
		"zero docs",
		"```",
		"<script>hiddenMarkup()</script>",
	}, "\n\n")
	writeMarkdown(t, filepath.Join(root, "docs", "Guide.md"), source)
	writeMarkdown(t, filepath.Join(root, "node_modules", "ignored.md"), "# Ignored")

	response := request(t, newTestApp(t, root), "/api/search-documents?project=.")
	if response.Code != http.StatusOK {
		t.Fatalf("search status = %d, want %d", response.Code, http.StatusOK)
	}
	if got := response.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	if got := response.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}

	var payload contract.SearchDocumentsResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Documents) != 1 {
		t.Fatalf("documents = %#v, want one", payload.Documents)
	}
	document := payload.Documents[0]
	if document.Path != "docs/Guide.md" || document.Name != "Guide.md" {
		t.Fatalf("document identity = %#v", document)
	}
	// Content search matches source lines, including Markdown markup.
	if document.Content != source {
		t.Fatalf("search content = %q, want original source", document.Content)
	}
	if strings.Contains(document.Content, root) {
		t.Fatalf("search content leaks the root: %q", document.Content)
	}
}

func TestSearchDocumentsSkipFilesGitIgnoresInLinkedWorktree(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	writeMarkdown(t, filepath.Join(home, ".config", "git", "ignore"), "global.md\n")

	parent := t.TempDir()
	admin := filepath.Join(parent, "main", ".git", "worktrees", "feature")
	root := filepath.Join(parent, "feature")
	writeMarkdown(t, filepath.Join(parent, "main", ".git", "info", "exclude"), "local.md\n")
	writeMarkdown(t, filepath.Join(admin, "commondir"), "../..\n")
	writeMarkdown(t, filepath.Join(root, ".git"), "gitdir: ../main/.git/worktrees/feature\n")
	writeMarkdown(t, filepath.Join(root, ".gitignore"), "ignored.md\n")
	for _, name := range []string{"kept.md", "ignored.md", "local.md", "global.md"} {
		writeMarkdown(t, filepath.Join(root, name), "# match")
	}

	response := request(t, newTestApp(t, root), "/api/search-documents?project=.")
	var payload contract.SearchDocumentsResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	var paths []string
	for _, document := range payload.Documents {
		paths = append(paths, document.Path)
	}
	if want := []string{".gitignore", "kept.md"}; !reflect.DeepEqual(paths, want) {
		t.Fatalf("searched paths = %v, want %v", paths, want)
	}
}

func TestSearchDocumentsRescansAndReportsUnreadableFiles(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "first.md"), "# First")
	app := newTestApp(t, root)

	first := request(t, app, "/api/search-documents?project=.")
	assertContains(t, first.Body.String(), "first.md")
	writeMarkdown(t, filepath.Join(root, "second.md"), "# Second")
	second := request(t, app, "/api/search-documents?project=.")
	assertContains(t, second.Body.String(), "first.md", "second.md")

	originalOpenFile := app.openFile
	app.openFile = func(name string) (fs.File, error) {
		if filepath.Base(name) == "second.md" {
			return nil, errors.New("test read failure")
		}
		return originalOpenFile(name)
	}
	partial := request(t, app, "/api/search-documents?project=.")
	if partial.Code != http.StatusOK {
		t.Fatalf("partial status = %d, want %d", partial.Code, http.StatusOK)
	}
	var payload contract.SearchDocumentsResponse
	if err := json.Unmarshal(partial.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Documents) != 1 || payload.Documents[0].Path != "first.md" {
		t.Fatalf("partial documents = %#v", payload.Documents)
	}
	if len(payload.Warnings) != 1 || !strings.Contains(payload.Warnings[0], "second.md: test read failure") {
		t.Fatalf("warnings = %#v", payload.Warnings)
	}
}

func TestSearchDocumentsEncodesHostileMarkdownAsJSON(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "hostile.md"), "# Safe\n\nText </script><script>alert(1)</script> tail")
	response := request(t, newTestApp(t, root), "/api/search-documents?project=.")
	if strings.Contains(response.Body.String(), "</script>") {
		t.Fatalf("JSON response contains an unescaped script terminator: %s", response.Body.String())
	}
	var payload contract.SearchDocumentsResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Documents) != 1 {
		t.Fatalf("documents = %#v", payload.Documents)
	}
}

func TestSearchDocumentsReturnsJSONForUnavailableProject(t *testing.T) {
	root := t.TempDir()
	app := newTestApp(t, root)
	if err := os.Remove(root); err != nil {
		t.Fatal(err)
	}
	response := request(t, app, "/api/search-documents?project=.")
	if response.Code != http.StatusNotFound {
		t.Fatalf("search status = %d, want %d", response.Code, http.StatusNotFound)
	}
	var payload errorResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Error == "" {
		t.Fatal("JSON error is empty")
	}
}

func TestBrowserAssetsAndCSP(t *testing.T) {
	app := newTestApp(t, t.TempDir())
	shell := request(t, app, "/")
	assetPattern := regexp.MustCompile(`/assets/[^"']+\.(?:css|js)`)
	targets := assetPattern.FindAllString(shell.Body.String(), -1)
	if len(targets) < 2 {
		t.Fatalf("shell assets = %v", targets)
	}
	for _, target := range targets {
		response := request(t, app, target)
		if response.Code != http.StatusOK {
			t.Errorf("GET %s status = %d, want %d", target, response.Code, http.StatusOK)
		}
		wantType := "text/javascript; charset=utf-8"
		if strings.HasSuffix(target, ".css") {
			wantType = "text/css; charset=utf-8"
		}
		if got := response.Header().Get("Content-Type"); got != wantType {
			t.Errorf("GET %s Content-Type = %q", target, got)
		}
	}
	entries, err := fs.ReadDir(assets, "dist")
	if err != nil {
		t.Fatal(err)
	}
	foundMermaidChunk := false
	foundMermaidModule := false
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "OndineMermaidDiagram-") && strings.HasSuffix(entry.Name(), ".js") {
			foundMermaidChunk = true
			if response := request(t, app, "/assets/"+entry.Name()); response.Code != http.StatusOK {
				t.Errorf("GET Mermaid chunk status = %d", response.Code)
			}
		}
		if strings.HasPrefix(entry.Name(), "all.generated-") && strings.HasSuffix(entry.Name(), ".wasm") {
			foundMermaidModule = true
			response := request(t, app, "/assets/"+entry.Name())
			if response.Code != http.StatusOK {
				t.Errorf("GET Mermaid module status = %d", response.Code)
			}
			// WebAssembly.compileStreaming rejects any other media type.
			if got := response.Header().Get("Content-Type"); got != "application/wasm" {
				t.Errorf("GET Mermaid module Content-Type = %q, want application/wasm", got)
			}
		}
	}
	if !foundMermaidChunk {
		t.Fatal("Mermaid chunk not found")
	}
	if !foundMermaidModule {
		t.Fatal("Mermaid WebAssembly module not found")
	}
	px0License := request(t, app, "/assets/vendor/PX0-LICENSE.txt")
	if px0License.Code != http.StatusOK {
		t.Fatalf("GET px0 license status = %d, want %d", px0License.Code, http.StatusOK)
	}
	assertContains(t, px0License.Body.String(), "MIT License", "Arpit Bhayani")
	csp := shell.Header().Get("Content-Security-Policy")
	wantCSP := "default-src 'none'; img-src 'self' data: blob: http: https:; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
	if csp != wantCSP {
		t.Errorf("Content-Security-Policy = %q, want %q", csp, wantCSP)
	}
}

// TestAppRescansOnEveryRequest reads an unfollowed project fresh: only a
// project live updates follow keeps its index (decision 0192).
func TestAppRescansOnEveryRequest(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "first.md"), "# First\n")
	app := newTestApp(t, root)

	first := request(t, app, "/api/tree?project=.")
	if strings.Contains(first.Body.String(), "second.md") {
		t.Fatal("second.md appeared before it existed")
	}
	writeMarkdown(t, filepath.Join(root, "second.md"), "# Second\n")
	second := request(t, app, "/api/tree?project=.")
	assertContains(t, second.Body.String(), "first.md", "second.md")
}

func TestAppRewritesLocalMarkdownLinksToViewRoutes(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "README.md"), "# Home\n")
	writeMarkdown(t, filepath.Join(root, "docs", "Guide.MD"), strings.Join([]string{
		"[root](../README.md#top)",
		"[sibling](Other.markdown?plain=1#details)",
		"[root relative](/README.md)",
		"[external](https://example.com/README.md)",
		"[anchor](#section)",
		"[other file](notes.txt)",
		"[directory](sub/)",
	}, "\n\n"))
	writeMarkdown(t, filepath.Join(root, "docs", "Other.markdown"), "# Other\n")

	document, data := requestPageData(t, newTestApp(t, root), "/api/page?project=.&path=docs%2FGuide.MD")
	if document.Code != http.StatusOK {
		t.Fatalf("document status = %d, want %d", document.Code, http.StatusOK)
	}
	body := data.Content
	assertContains(t, body,
		`href="/view?project=.&amp;path=README.md#top"`,
		`href="/view?project=.&amp;path=docs%2FOther.markdown&amp;plain=1#details"`,
		`href="/view?project=.&amp;path=README.md"`,
		`href="https://example.com/README.md"`,
		`href="#section"`,
		`href="sub/"`,
		`href="/view?project=.&amp;path=docs%2Fnotes.txt"`,
	)
}

func TestAppRewritesLocalImageURLs(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "docs", "Guide.md"), strings.Join([]string{
		"![nested](../images/example.png#crop)",
		"![root](/images/example.svg?theme=dark)",
		"![query](local.webp?path=ignored&size=2)",
		"![external](https://example.com/image.png)",
		"![data](data:image/png;base64,AAAA)",
		"![blob](blob:https://example.com/id)",
		"![protocol relative](//example.com/image.png)",
	}, "\n\n"))

	response, data := requestPageData(t, newTestApp(t, root), "/api/page?project=.&path=docs%2FGuide.md")
	if response.Code != http.StatusOK {
		t.Fatalf("document status = %d, want %d", response.Code, http.StatusOK)
	}
	assertContains(t, data.Content,
		`src="/api/image?project=.&amp;path=images%2Fexample.png#crop"`,
		`src="/api/image?project=.&amp;path=images%2Fexample.svg&amp;theme=dark"`,
		`src="/api/image?project=.&amp;path=docs%2Flocal.webp&amp;size=2"`,
		`src="https://example.com/image.png"`,
		`src="data:image/png;base64,AAAA"`,
		`src="blob:https://example.com/id"`,
		`src="//example.com/image.png"`,
	)
}

func TestAppServesSupportedImages(t *testing.T) {
	root := t.TempDir()
	tests := []struct {
		name        string
		contentType string
	}{
		{name: "image.png", contentType: "image/png"},
		{name: "image.jpg", contentType: "image/jpeg"},
		{name: "image.jpeg", contentType: "image/jpeg"},
		{name: "image.gif", contentType: "image/gif"},
		{name: "image.webp", contentType: "image/webp"},
		{name: "image.avif", contentType: "image/avif"},
		{name: "image.svg", contentType: "image/svg+xml"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			content := []byte("exact bytes for " + test.name)
			name := filepath.Join(root, "images", test.name)
			if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(name, content, 0o644); err != nil {
				t.Fatal(err)
			}

			response := request(t, newTestApp(t, root), "/api/image?project=.&path=images%2F"+test.name)
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", response.Code, http.StatusOK)
			}
			if got := response.Header().Get("Content-Type"); got != test.contentType {
				t.Errorf("Content-Type = %q, want %q", got, test.contentType)
			}
			if got := response.Header().Get("Cache-Control"); got != "no-cache" {
				t.Errorf("Cache-Control = %q, want no-cache", got)
			}
			if got := response.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
			}
			if got := response.Body.Bytes(); !bytes.Equal(got, content) {
				t.Errorf("body = %q, want %q", got, content)
			}
		})
	}
}

func TestAppRejectsUnsafeAndUnavailableImages(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "directory.png", "nested.md"), "# nested")
	if err := os.WriteFile(filepath.Join(root, "notes.txt"), []byte("not an image"), 0o644); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "outside.png")
	if err := os.WriteFile(outside, []byte("outside"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "escape.png")); err != nil {
		t.Fatal(err)
	}

	app := newTestApp(t, root)
	for _, target := range []string{
		"/api/image?project=.",
		"/api/image?project=.&path=missing.png",
		"/api/image?project=.&path=notes.txt",
		"/api/image?project=.&path=directory.png",
		"/api/image?project=.&path=..%2Foutside.png",
		"/api/image?project=.&path=%2Foutside.png",
		"/api/image?project=.&path=escape.png",
	} {
		t.Run(target, func(t *testing.T) {
			response := request(t, app, target)
			if response.Code != http.StatusNotFound {
				t.Errorf("status = %d, want %d", response.Code, http.StatusNotFound)
			}
		})
	}
}

func TestAppHandlesEmptyMissingAndUnsafeSelections(t *testing.T) {
	root := t.TempDir()
	app := newTestApp(t, root)

	_, empty := requestTreeData(t, app, "/api/tree?project=.")
	if !empty.Empty {
		t.Fatal("empty root was not reported empty")
	}

	missing := request(t, app, "/api/page?project=.&path=missing.md")
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing status = %d, want %d", missing.Code, http.StatusNotFound)
	}
	assertContains(t, missing.Body.String(), "unavailable")

	unsafe := request(t, app, "/api/page?project=.&path=..%2Foutside.md")
	if unsafe.Code != http.StatusBadRequest {
		t.Fatalf("unsafe status = %d, want %d", unsafe.Code, http.StatusBadRequest)
	}

	noSelection := request(t, app, "/api/page?project=.&path=")
	if noSelection.Code != http.StatusBadRequest {
		t.Fatalf("empty selection status = %d, want %d", noSelection.Code, http.StatusBadRequest)
	}

	// The shell never reads a page (decision 0192): review tabs, Welcome,
	// and the Browser tab load like any other route.
	for _, target := range []string{"/view?project=.&path=missing.md", "/view?project=.", "/view?project=.&review=working", "/view?project=.&commit=" + strings.Repeat("a", 40), "/view?project=.&welcome=1", "/view?project=.&browser=1"} {
		review := request(t, app, target)
		if review.Code != http.StatusOK {
			t.Fatalf("%s status = %d, want %d", target, review.Code, http.StatusOK)
		}
		if strings.Contains(review.Body.String(), "No file was selected.") {
			t.Fatalf("%s embedded a missing-file error", target)
		}
	}
}

func TestAppRejectsUnknownRoutesAndMethods(t *testing.T) {
	app := newTestApp(t, t.TempDir())
	unknown := request(t, app, "/unknown")
	if unknown.Code != http.StatusNotFound {
		t.Fatalf("unknown status = %d, want %d", unknown.Code, http.StatusNotFound)
	}

	req := localRequest(http.MethodPost, "/")
	response := httptest.NewRecorder()
	app.ServeHTTP(response, req)
	if response.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST status = %d, want %d", response.Code, http.StatusMethodNotAllowed)
	}

	req = localRequest(http.MethodPost, "/api/search-documents?project=.")
	response = httptest.NewRecorder()
	app.ServeHTTP(response, req)
	if response.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST search status = %d, want %d", response.Code, http.StatusMethodNotAllowed)
	}
}

// localRequest addresses the server as a browser on this machine does.
func localRequest(method, target string) *http.Request {
	req := httptest.NewRequest(method, target, nil)
	req.Host = "127.0.0.1:7971"
	return req
}

func TestServerRefusesOtherHosts(t *testing.T) {
	app := newTestApp(t, t.TempDir())
	for host, want := range map[string]int{
		"localhost:7971":    http.StatusOK,
		"LOCALHOST":         http.StatusOK,
		"127.0.0.1:7971":    http.StatusOK,
		"[::1]:7971":        http.StatusOK,
		"192.168.1.20:7971": http.StatusOK,
		// A rebound DNS name resolves here but names another site.
		"attacker.example:7971": http.StatusForbidden,
		"localhost.example":     http.StatusForbidden,
		"":                      http.StatusForbidden,
	} {
		req := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
		req.Host = host
		response := httptest.NewRecorder()
		app.ServeHTTP(response, req)
		if response.Code != want {
			t.Errorf("Host %q status = %d, want %d", host, response.Code, want)
		}
	}
}

func TestHostPolicyAllowsListedNamesOnItsHandlerOnly(t *testing.T) {
	app := newTestApp(t, t.TempDir())
	tailnet := app.Handler(HostPolicy{AllowedHosts: []string{"box.tail1234.ts.net"}})
	for host, want := range map[string][2]int{
		// [ServeHTTP, the tailnet handler]
		"box.tail1234.ts.net":       {http.StatusForbidden, http.StatusOK},
		"box.tail1234.ts.net:7971":  {http.StatusForbidden, http.StatusOK},
		"BOX.Tail1234.ts.net.:7971": {http.StatusForbidden, http.StatusOK},
		"127.0.0.1:7971":            {http.StatusOK, http.StatusOK},
		"localhost":                 {http.StatusOK, http.StatusOK},
		"other.tail1234.ts.net":     {http.StatusForbidden, http.StatusForbidden},
		"box.tail1234.ts.net.evil":  {http.StatusForbidden, http.StatusForbidden},
		"evil.box.tail1234.ts.net":  {http.StatusForbidden, http.StatusForbidden},
		"attacker.example:7971":     {http.StatusForbidden, http.StatusForbidden},
		"":                          {http.StatusForbidden, http.StatusForbidden},
	} {
		for i, handler := range []http.Handler{app, tailnet} {
			req := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
			req.Host = host
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, req)
			if response.Code != want[i] {
				t.Errorf("handler %d, Host %q status = %d, want %d", i, host, response.Code, want[i])
			}
		}
	}
	if (HostPolicy{AllowedHosts: []string{""}}).Allows("") {
		t.Error("an empty allowed name allows an empty Host")
	}
}

// testRoots builds the served root set from paths.
func testRoots(t *testing.T, paths ...string) *projects.RootSet {
	t.Helper()
	roots, err := projects.NewRootSet(paths)
	if err != nil {
		t.Fatal(err)
	}
	return roots
}

func newTestApp(t *testing.T, root string) *App {
	t.Helper()
	app, err := New(Config{Roots: testRoots(t, root), Depth: 5})
	if err != nil {
		t.Fatal(err)
	}
	return app
}

// rootProject matches project "." in a test target: tests address the first
// served root by it.
var rootProject = regexp.MustCompile(`project=\.(&|#|$)`)

func request(t *testing.T, handler http.Handler, target string) *httptest.ResponseRecorder {
	t.Helper()
	if app, ok := handler.(*App); ok {
		target = rootProject.ReplaceAllString(target, "project="+url.QueryEscape(app.roots.List()[0])+"$1")
	}
	req := localRequest(http.MethodGet, target)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	return response
}

func requestPageData(t *testing.T, handler http.Handler, target string) (*httptest.ResponseRecorder, contract.PageData) {
	t.Helper()
	response := request(t, handler, target)
	var data contract.PageData
	if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	if app, ok := handler.(*App); ok {
		// Links in previews name the first root as ".", as targets do.
		data.Content = strings.ReplaceAll(data.Content, "project="+url.QueryEscape(app.roots.List()[0])+"&amp;", "project=.&amp;")
	}
	return response, data
}

func requestTreeData(t *testing.T, handler http.Handler, target string) (*httptest.ResponseRecorder, contract.TreeData) {
	t.Helper()
	response := request(t, handler, target)
	var data contract.TreeData
	if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	return response, data
}

func writeMarkdown(t *testing.T, name, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func assertContains(t *testing.T, value string, substrings ...string) {
	t.Helper()
	for _, substring := range substrings {
		if !strings.Contains(value, substring) {
			t.Errorf("response does not contain %q\n%s", substring, value)
		}
	}
}

// TestEveryAPIFixtureDecodesStrictly keeps every frontend fixture in a server
// response shape: unknown fields fail, and a new fixture needs a shape here.
func TestEveryAPIFixtureDecodesStrictly(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "..", "testdata", "api", "default")
	names, err := filepath.Glob(filepath.Join(dir, "*.json"))
	if err != nil || len(names) == 0 {
		t.Fatalf("fixtures = %v, %v", names, err)
	}
	shapes := []struct {
		pattern string
		value   func() any
	}{
		{"page-*.json", func() any { return &contract.PageData{} }},
		{"tree.json", func() any { return &contract.TreeData{} }},
		{"changes*.json", func() any { return &contract.ChangesResponse{} }},
		{"diff-*.json", func() any { return &contract.DiffResponse{} }},
		{"commits*.json", func() any { return &contract.CommitsResponse{} }},
		{"commit-files.json", func() any { return &contract.CommitFilesResponse{} }},
		{"commit-state*.json", func() any { return &contract.CommitState{} }},
		{"branch-files*.json", func() any { return &contract.BranchFilesResponse{} }},
		{"branch-stack.json", func() any { return &contract.StackResponse{} }},
		{"range-files.json", func() any { return &contract.RangeFilesResponse{} }},
		{"refs.json", func() any { return &contract.RefsResponse{} }},
		{"compare-stats*.json", func() any { return &contract.CompareStatsResponse{} }},
		{"blame*.json", func() any { return &contract.BlameResponse{} }},
		{"projects.json", func() any { return &contract.ProjectsResponse{} }},
		{"directories.json", func() any { return &contract.DirectoriesResponse{} }},
		{"roots-opened.json", func() any { return &contract.OpenedRoot{} }},
		{"roots-removed.json", func() any { return &contract.RemovedRoot{} }},
		{"navigation-status.json", func() any { return &contract.NavigationStatus{} }},
		{"definition.json", func() any { return &contract.NavigationResult{} }},
		{"references.json", func() any { return &contract.NavigationResult{} }},
		{"search-documents.json", func() any { return &contract.SearchDocumentsResponse{} }},
		{"format-settings.json", func() any { return &contract.FormatResult{} }},
		{"format-error.json", func() any { return &errorResponse{} }},
		{"error-*.json", func() any { return &errorResponse{} }},
		{"metrics*.json", func() any { return &contract.ProcessMetrics{} }},
		{"diagnostics.json", func() any { return &contract.Diagnostics{} }},
		{"walkthroughs.json", func() any { return &[]contract.WalkthroughSummary{} }},
		{"walkthrough-*.json", func() any { return &contract.Walkthrough{} }},
		{"feedback.json", func() any { return &contract.Feedback{} }},
		{"feedback-list.json", func() any { return &[]contract.FeedbackSummary{} }},
		{"events-status.json", func() any { return &contract.StatusEvent{} }},
		{"events-change.json", func() any { return &contract.ChangeEvent{} }},
	}
	for _, name := range names {
		matched := false
		for _, shape := range shapes {
			if ok, _ := filepath.Match(shape.pattern, filepath.Base(name)); ok {
				decodeFixture(t, name, shape.value())
				matched = true
				break
			}
		}
		if !matched {
			t.Errorf("%s has no server response shape", name)
		}
	}
}
