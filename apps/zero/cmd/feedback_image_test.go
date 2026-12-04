package cmd

import (
	"bytes"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/flexdinesh/zero/internal/app"
	"github.com/flexdinesh/zero/internal/feedback"
	"github.com/flexdinesh/zero/internal/mcp"
	"github.com/flexdinesh/zero/pkg/contract"
)

// afterPNG writes a 468×144 PNG, the fixed region captured again, with a
// text chunk the store must strip, and returns its path.
func afterPNG(t *testing.T) string {
	t.Helper()
	picture := image.NewNRGBA(image.Rect(0, 0, 468, 144))
	for x := range 468 {
		for y := range 144 {
			picture.Set(x, y, color.NRGBA{R: 50, G: 93, B: 200, A: 255})
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, picture); err != nil {
		t.Fatal(err)
	}
	data := encoded.Bytes()
	// tEXt "Comment\0secret" before IEND.
	chunk := []byte{0, 0, 0, 14, 't', 'E', 'X', 't', 'C', 'o', 'm', 'm', 'e', 'n', 't', 0, 's', 'e', 'c', 'r', 'e', 't'}
	crc := crc32.ChecksumIEEE(chunk[4:])
	chunk = append(chunk, byte(crc>>24), byte(crc>>16), byte(crc>>8), byte(crc))
	end := len(data) - 12
	withText := append(append(append([]byte{}, data[:end]...), chunk...), data[end:]...)
	name := filepath.Join(t.TempDir(), "after.png")
	if err := os.WriteFile(name, withText, 0o600); err != nil {
		t.Fatal(err)
	}
	return name
}

func TestFeedbackReplyAttachesAnImage(t *testing.T) {
	root, _ := publishRepo(t)
	opts := testFeedbackOptions(t, root)
	visualThread(t, opts, root)
	asJSON := opts
	asJSON.json = true
	stdout, _, err := runFeedback(t, showFeedback, asJSON, "")
	var shown contract.Feedback
	if err != nil || json.Unmarshal([]byte(stdout), &shown) != nil {
		t.Fatalf("show --json = %s, %v", stdout, err)
	}
	id := shown.ID

	reply := opts
	reply.message, reply.hasMessage, reply.resolve, reply.attach = "Save now sits inside the card.", true, true, afterPNG(t)
	stdout, stderr, err := runFeedback(t, replyFeedback, reply, "", id, "1")
	if err != nil || !strings.HasPrefix(stdout, "replied to thread 1 (resolved) with image at-") || !strings.HasSuffix(stdout, " (468×144)\n") {
		t.Fatalf("reply --attach = %q, %v\n%s", stdout, err, stderr)
	}

	all := asJSON
	all.all = true
	stdout, _, err = runFeedback(t, showFeedback, all, "")
	if err != nil || json.Unmarshal([]byte(stdout), &shown) != nil || len(shown.Threads) != 1 || len(shown.Threads[0].Messages) != 2 {
		t.Fatalf("show --all --json = %s, %v", stdout, err)
	}
	image := shown.Threads[0].Messages[1].Image
	file := feedback.NewStore(opts.feedbackDir).AttachmentFile(app.FeedbackRepository(root), id, image.Attachment.ID)
	if image == nil || !image.Available || image.Attachment.Path != file || image.Attachment.Width != 468 {
		t.Fatalf("reply image = %+v, want available at %s", image, file)
	}
	stored, err := os.ReadFile(file)
	if err != nil || bytes.Contains(stored, []byte("secret")) {
		t.Errorf("stored image = %d bytes, %v; want its metadata stripped", len(stored), err)
	}

	markdown := opts
	markdown.all = true
	stdout, _, err = runFeedback(t, showFeedback, markdown, "")
	if want := "Save now sits inside the card.\nImage: zero feedback attachment " + id + " " + image.Attachment.ID + " [-o image.png]\n"; err != nil || !strings.Contains(stdout, want) || strings.Contains(stdout, file) {
		t.Errorf("show =\n%s\nwant %q", stdout, want)
	}

	// The feedback ID alone finds the reply's image, which has no region.
	if stdout, _, err := runFeedback(t, attachmentFeedback, opts, "", id, image.Attachment.ID); err != nil || stdout != file+"\n" {
		t.Errorf("attachment of the reply image = %q, %v", stdout, err)
	}
	cropped := opts
	cropped.output, cropped.crop, cropped.cropSet = "-", defaultCropMargin, true
	if _, _, err := runFeedback(t, attachmentFeedback, cropped, "", id, image.Attachment.ID); err == nil || err.Error() != image.Attachment.ID+" is the image of thread 1's message 2, which has no region to crop; read it whole" {
		t.Errorf("attachment --crop of the reply image = %v", err)
	}

	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	stdout, _, _ = runFeedback(t, showFeedback, markdown, "")
	if !strings.Contains(stdout, "Image: not stored (dropped for the storage budget, or its file is missing)\n") {
		t.Errorf("show with the reply image gone =\n%s", stdout)
	}
	if _, _, err := runFeedback(t, attachmentFeedback, opts, "", id, image.Attachment.ID); err == nil || !strings.HasPrefix(err.Error(), "image "+image.Attachment.ID+" of "+id+" is not stored") {
		t.Errorf("attachment of a removed reply image = %v", err)
	}
}

func TestFeedbackReplyRefusesImagesZeroDoesNotStore(t *testing.T) {
	root, _ := publishRepo(t)
	opts := testFeedbackOptions(t, root)
	userThread(t, opts, root, []int{1, 1}, "Rename it.")
	asJSON := opts
	asJSON.json = true
	stdout, _, _ := runFeedback(t, showFeedback, asJSON, "")
	var shown contract.Feedback
	if err := json.Unmarshal([]byte(stdout), &shown); err != nil {
		t.Fatal(err)
	}
	jpeg := filepath.Join(t.TempDir(), "after.jpg")
	if err := os.WriteFile(jpeg, []byte("\xff\xd8\xff\xe0 not a png"), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, test := range map[string]struct{ attach, want string }{
		"not a PNG": {jpeg, jpeg + ": invalid image: not a PNG; zero stores PNG only, so save the screenshot as PNG"},
		"missing":   {filepath.Join(t.TempDir(), "gone.png"), "read the image to attach: open "},
	} {
		reply := opts
		reply.message, reply.hasMessage, reply.attach = "Done.", true, test.attach
		if _, _, err := runFeedback(t, replyFeedback, reply, "", shown.ID, "1"); err == nil || !strings.HasPrefix(err.Error(), test.want) {
			t.Errorf("%s: reply --attach = %v, want %q", name, err, test.want)
		}
	}
	// Nothing was posted.
	stdout, _, _ = runFeedback(t, showFeedback, asJSON, "")
	if err := json.Unmarshal([]byte(stdout), &shown); err != nil || len(shown.Threads) != 1 || len(shown.Threads[0].Messages) != 1 {
		t.Errorf("thread after refused replies = %s", stdout)
	}
}

func TestMCPFeedbackReplyAttachesAnImage(t *testing.T) {
	root, _ := publishRepo(t)
	opts := testMCPOptions(t, root)
	thread, _ := visualThread(t, feedbackOptions{feedbackDir: opts.feedbackDir}, root)
	session := connectMCP(t, opts)
	text, _, _ := callMCP(t, session, mcp.ToolFeedbackShow, map[string]any{})
	id := strings.TrimPrefix(strings.SplitN(text, "\n", 2)[0], "# Feedback ")

	text, failed, _ := callMCP(t, session, mcp.ToolFeedbackReply, map[string]any{"id": id, "thread": thread.Number, "message": "Fixed.", "attach": "after.png"})
	if !failed || !strings.Contains(text, `attach must be an absolute path to a PNG on this machine, not "after.png"`) {
		t.Errorf("relative attach = %q, failed %v", text, failed)
	}
	text, failed, result := callMCP(t, session, mcp.ToolFeedbackReply, map[string]any{"id": id, "thread": thread.Number, "message": "Fixed.", "status": "resolved", "attach": afterPNG(t)})
	if failed || !strings.Contains(text, " (resolved) with image at-") {
		t.Fatalf("feedback_reply with attach = %q, failed %v", text, failed)
	}
	var posted contract.FeedbackThread
	data, _ := json.Marshal(result.StructuredContent)
	if err := json.Unmarshal(data, &posted); err != nil || len(posted.Messages) != 2 || posted.Messages[1].Image == nil {
		t.Fatalf("structured thread = %s, %v", data, err)
	}
	attachment := posted.Messages[1].Image.Attachment.ID

	text, _, _ = callMCP(t, session, mcp.ToolFeedbackShow, map[string]any{"all": true})
	if want := "Image: feedback_attachment {\"id\": \"" + id + "\", \"attachment\": \"" + attachment + "\"}\n"; !strings.Contains(text, want) {
		t.Errorf("feedback_show =\n%s\nwant %q", text, want)
	}
	text, _, result = callMCP(t, session, mcp.ToolFeedbackAttachment, map[string]any{"id": id, "attachment": attachment})
	if result.IsError || len(result.Content) != 2 || text != "Image of thread 1's message 2, "+attachment+" of "+id+": 468×144" {
		t.Errorf("feedback_attachment of the reply image = %q, %+v", text, result.Content)
	}
	if _, ok := result.Content[1].(*sdk.ImageContent); !ok {
		t.Errorf("second content = %+v, want an image", result.Content[1])
	}
	text, failed, _ = callMCP(t, session, mcp.ToolFeedbackAttachment, map[string]any{"id": id, "attachment": attachment, "crop": 24})
	if !failed || !strings.Contains(text, "which has no region to crop; read it whole: omit crop") {
		t.Errorf("crop of the reply image = %q, failed %v", text, failed)
	}
}
