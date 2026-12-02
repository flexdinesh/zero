package client_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"

	"github.com/flexdinesh/zero/pkg/client"
	"github.com/flexdinesh/zero/pkg/contract"
)

func revisionOf(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

// Saving, its conflicts and refusals, and buffer diffs agree across
// transports (decision 0196).
func TestEditingParityAcrossTransports(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	page := f.same(t, "Page", func(c client.Client) outcome {
		return result(c.Page(ctx, contract.PageRequest{Project: f.root, Path: "notes/today.md"}))
	})
	if data, ok := page.Value.(contract.PageData); page.Err != nil || !ok || !data.Editable || data.Revision != revisionOf("today\n") {
		t.Fatalf("Page = %+v", page)
	}

	// Each transport saves on the last one's revision.
	base := revisionOf("today\n")
	for _, transport := range f.transports {
		content := "saved over " + transport.name + "\n"
		saved, err := transport.client.Save(ctx, contract.SaveDocument{Project: f.root, Path: "notes/today.md", BaseRevision: base, Content: content})
		if err != nil || saved != (contract.DocumentSaved{Revision: revisionOf(content), Size: int64(len(content))}) {
			t.Errorf("Save over %s = %+v, %v", transport.name, saved, err)
		}
		if got, _ := os.ReadFile(filepath.Join(f.root, "notes", "today.md")); string(got) != content {
			t.Errorf("after Save over %s the file = %q", transport.name, got)
		}
		base = saved.Revision
	}

	stale := f.same(t, "Save on a stale base", func(c client.Client) outcome {
		return result(c.Save(ctx, contract.SaveDocument{Project: f.root, Path: "notes/today.md", BaseRevision: revisionOf("today\n"), Content: "stale\n"}))
	})
	if kindOf(stale.Err) != contract.KindConflict || codeOf(stale.Err) != contract.CodeFileChanged {
		t.Errorf("Save on a stale base = %+v; want conflict %s", stale, contract.CodeFileChanged)
	}

	diff := f.same(t, "BufferDiff", func(c client.Client) outcome {
		return result(c.BufferDiff(ctx, contract.BufferDiffRequest{Project: f.root, Path: "README.md", Content: "# Hello\nworld\n"}))
	})
	if response, ok := diff.Value.(contract.DiffResponse); diff.Err != nil || !ok || response.Status != contract.ChangeModified || response.LineDiff == nil || response.LineDiff.Additions != 1 {
		t.Errorf("BufferDiff = %+v", diff)
	}

	f.roots.SetReadOnly(f.root, true)
	refused := f.same(t, "Save in a read-only root", func(c client.Client) outcome {
		return result(c.Save(ctx, contract.SaveDocument{Project: f.root, Path: "notes/today.md", BaseRevision: base, Content: "refused\n"}))
	})
	if kindOf(refused.Err) != contract.KindForbidden || codeOf(refused.Err) != contract.CodeReadOnly {
		t.Errorf("Save in a read-only root = %+v; want forbidden %s", refused, contract.CodeReadOnly)
	}
	blocked := f.same(t, "Page in a read-only root", func(c client.Client) outcome {
		return result(c.Page(ctx, contract.PageRequest{Project: f.root, Path: "notes/today.md"}))
	})
	if data, ok := blocked.Value.(contract.PageData); !ok || data.Editable || data.EditBlocked != contract.EditReadOnlyRoot || data.Revision != base {
		t.Errorf("Page in a read-only root = %+v", blocked)
	}
}
