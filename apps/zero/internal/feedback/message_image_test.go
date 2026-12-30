package feedback

import (
	"errors"
	"os"
	"strings"
	"testing"
)

// stageImage stages a PNG for repository and returns its metadata, for a
// message to attach (decision 0197).
func stageImage(t *testing.T, service *Service, repository string) *Attachment {
	t.Helper()
	upload, err := service.Stage(repository, testPNG(t, 3, 2))
	if err != nil {
		t.Fatal(err)
	}
	image, live, found := service.Staged(repository, upload.ID)
	if !found || !live {
		t.Fatalf("Staged(%s) = %v, %v", upload.ID, live, found)
	}
	return &image
}

func TestAMessageAttachesAnUpload(t *testing.T) {
	service, _ := testService(t)
	created, thread, err := service.AddThread(Target{Repository: "r", Branch: "b", Project: "/p"}, stageVisual(t, service, "r", 4, 4))
	if err != nil {
		t.Fatal(err)
	}
	image := stageImage(t, service, "r")
	stored, replied, err := service.AddMessage("r", created.ID, "/p", NewMessage{Thread: thread.Number, Author: AuthorAgent, Body: "fixed", Status: StatusResolved, Image: image})
	if err != nil {
		t.Fatal(err)
	}
	last := replied.Messages[len(replied.Messages)-1]
	if last.Image == nil || *last.Image != *image || replied.Status != StatusResolved {
		t.Fatalf("reply = %+v, status %s; want image %+v, resolved", last, replied.Status, *image)
	}
	if _, err := os.Lstat(service.store.stagingFile("r", image.ID)); !os.IsNotExist(err) {
		t.Errorf("staged image after the reply = %v, want moved", err)
	}
	name, metadata, err := service.AttachmentFile(stored, image.ID)
	if err != nil || name != service.store.AttachmentFile("r", created.ID, image.ID) || metadata != *image {
		t.Errorf("AttachmentFile(reply image) = %s, %+v, %v", name, metadata, err)
	}

	// The same upload cannot be attached twice.
	_, _, err = service.AddMessage("r", created.ID, "/p", NewMessage{Thread: thread.Number, Author: AuthorAgent, Body: "again", Image: image})
	if err == nil || err.Error() != "invalid feedback: attachment: "+StaleUpload {
		t.Errorf("attaching a taken upload = %v", err)
	}

	// A sweep keeps an image a message holds.
	if _, err := service.Stage("r", testPNG(t, 1, 1)); err != nil {
		t.Fatal(err)
	}
	if !service.HasAttachment("r", created.ID, image.ID) {
		t.Error("the sweep removed a message's image")
	}

	// Deleting the thread deletes its screenshot and its messages' images.
	if _, err := service.DeleteThread("r", created.ID, thread.Number); err != nil {
		t.Fatal(err)
	}
	for _, attachment := range []string{thread.Visual.Attachment.ID, image.ID} {
		if service.HasAttachment("r", created.ID, attachment) {
			t.Errorf("attachment %s after its thread was deleted is still stored", attachment)
		}
	}
}

func TestACodeThreadMessageAttachesAnImage(t *testing.T) {
	service, _ := testService(t)
	created, thread, err := service.AddThread(Target{Repository: "r", Branch: "b", Project: "/p"}, NewThread{Anchor: lineAnchor("a.go", 1, 1), Author: AuthorUser, Body: "x"})
	if err != nil {
		t.Fatal(err)
	}
	image := stageImage(t, service, "r")
	stored, _, err := service.AddMessage("r", created.ID, "/p", NewMessage{Thread: thread.Number, Author: AuthorAgent, Body: "see", Image: image})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := service.AttachmentFile(stored, image.ID); err != nil {
		t.Errorf("a code thread's reply image = %v", err)
	}
}

func TestMessageImagesCountAgainstTheBudget(t *testing.T) {
	service, _ := testService(t)
	target := Target{Repository: "r", Branch: "b", Project: "/p"}
	created, first, err := service.AddThread(target, stageVisual(t, service, "r", 1, 1))
	if err != nil {
		t.Fatal(err)
	}
	target.ID = created.ID
	for range MaxAttachmentsPerFeedback/2 - 1 {
		if _, _, err := service.AddThread(target, stageVisual(t, service, "r", 1, 1)); err != nil {
			t.Fatal(err)
		}
	}
	// Every thread's reply attaches an image: 64 attachments in all.
	var firstReply *Attachment
	for number := 1; number <= MaxAttachmentsPerFeedback/2; number++ {
		image := stageImage(t, service, "r")
		if number == 1 {
			firstReply = image
		}
		if _, _, err := service.AddMessage("r", created.ID, "/p", NewMessage{Thread: number, Author: AuthorAgent, Body: "look", Image: image}); err != nil {
			t.Fatalf("reply %d: %v", number, err)
		}
	}
	_, _, err = service.AddMessage("r", created.ID, "/p", NewMessage{Thread: 2, Author: AuthorAgent, Body: "more", Image: stageImage(t, service, "r")})
	if !errors.Is(err, ErrFull) || !strings.Contains(err.Error(), "holds 64 screenshots") {
		t.Fatalf("image 65 with every thread open = %v", err)
	}
	// Closing thread 1 lets its screenshot and its reply's image go.
	if _, _, err := service.AddMessage("r", created.ID, "/p", NewMessage{Thread: 1, Author: AuthorUser, Status: StatusResolved}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := service.AddMessage("r", created.ID, "/p", NewMessage{Thread: 2, Author: AuthorAgent, Body: "more", Image: stageImage(t, service, "r")}); err != nil {
		t.Fatalf("image 65 after closing a thread = %v", err)
	}
	if service.HasAttachment("r", created.ID, first.Visual.Attachment.ID) && service.HasAttachment("r", created.ID, firstReply.ID) {
		t.Error("the budget kept every image of the closed thread")
	}
}
