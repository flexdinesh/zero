package feedback

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"time"
)

// ErrFull wraps a write past a limit: threads per feedback, messages per
// thread, or attachment bounds.
var ErrFull = errors.New("feedback is full")

// idAlphabet is lowercase base32 (RFC 4648).
const idAlphabet = "abcdefghijklmnopqrstuvwxyz234567"

// Service reads and changes feedback. Every transport (HTTP, in process, the
// CLI) goes through it.
type Service struct {
	store  *Store
	now    func() time.Time
	random io.Reader
}

// NewService returns a service over store.
func NewService(store *Store) *Service {
	return &Service{store: store, now: time.Now, random: rand.Reader}
}

// Target names the feedback a new thread joins: ID's in Repository, or else
// Branch's, created when missing. Project is the writer's directory and
// Identity its repository's identity, "" for none (decision 0188).
type Target struct {
	Repository string
	Branch     string
	ID         string
	Project    string
	Identity   string
}

// NewThread is a thread's code Anchor or Visual target and its first
// message. Name is an agent's own name. A Visual's attachment is a live
// upload's ID and metadata (Store.Staged).
type NewThread struct {
	Anchor *Anchor
	Visual *Visual
	Author string
	Name   string
	Body   string
}

// NewMessage is a reply, a status change, or both, to thread Thread. A user
// message without a status reopens a closed thread. Image is a live
// upload's ID and metadata (Store.Staged) to attach (decision 0197).
type NewMessage struct {
	Thread int
	Author string
	Name   string
	Body   string
	Status string
	Image  *Attachment
}

// List returns a repository's feedback, most recently updated first.
func (s *Service) List(repository string) ([]Summary, error) { return s.store.List(repository) }

// Get returns a repository's feedback by ID, or ErrNotFound.
func (s *Service) Get(repository, id string) (Feedback, error) { return s.store.Get(repository, id) }

// Find returns a repository branch's feedback, or ErrNotFound.
func (s *Service) Find(repository, branch string) (Feedback, error) {
	return s.store.Find(repository, branch)
}

// RepositoryOf returns the repository key of the most recently updated
// feedback that records identity (decision 0188).
func (s *Service) RepositoryOf(identity string) (string, bool) { return s.store.RepositoryOf(identity) }

// Locate returns the feedback with ID in any repository, or ErrNotFound.
func (s *Service) Locate(id string) (Feedback, error) { return s.store.Locate(id) }

// Delete removes a repository's feedback, or returns ErrNotFound.
func (s *Service) Delete(repository, id string) error { return s.store.Delete(repository, id) }

// AddThread starts a thread in target's feedback, creating the feedback for
// the branch when target names no ID. A visual thread's upload moves into
// the feedback (Store.adopt); one that is gone is a Problems error. It
// returns the stored feedback and the new thread.
func (s *Service) AddThread(target Target, thread NewThread) (Feedback, Thread, error) {
	now := s.now().UTC()
	id := target.ID
	if id == "" {
		created, err := s.store.Ensure(target.Repository, target.Branch, target.Project, now, s.newID)
		if err != nil {
			return Feedback{}, Thread{}, err
		}
		id = created.ID
	}
	var added Thread
	stored, err := s.store.Update(target.Repository, id, func(f *Feedback) error {
		if len(f.Threads) >= MaxThreads {
			return fmt.Errorf("%w: feedback %s has %d threads, the most it may hold", ErrFull, f.ID, MaxThreads)
		}
		if thread.Visual != nil {
			if err := s.store.adopt(f, thread.Visual.Attachment.ID, "visual.attachment", now); err != nil {
				return err
			}
		}
		added = Thread{
			Number:    max(f.NextThread, 1),
			Status:    StatusOpen,
			Anchor:    thread.Anchor,
			Visual:    thread.Visual,
			Messages:  []Message{{Number: 1, Author: thread.Author, Name: thread.Name, Body: thread.Body, CreatedAt: now}},
			CreatedAt: now,
			UpdatedAt: now,
		}
		f.NextThread = added.Number + 1
		f.Threads = append(f.Threads, added)
		f.Project = target.Project
		if target.Identity != "" {
			f.Identity = target.Identity
		}
		f.UpdatedAt = now
		return nil
	})
	if err != nil {
		return Feedback{}, Thread{}, err
	}
	return stored, added, nil
}

// AddMessage adds a message to a thread of repository's feedback id and
// applies its status: a given status is set (open reopens); a user message
// without one reopens a closed thread and records that it did. A message's
// image moves into the feedback as a visual thread's upload does
// (Store.adopt). A thread the feedback lacks, or an upload that is gone, is
// a Problems error.
func (s *Service) AddMessage(repository, id, project string, message NewMessage) (Feedback, Thread, error) {
	now := s.now().UTC()
	var changed Thread
	stored, err := s.store.Update(repository, id, func(f *Feedback) error {
		index := slices.IndexFunc(f.Threads, func(thread Thread) bool { return thread.Number == message.Thread })
		if index < 0 {
			return Problems{{Field: "thread", Message: fmt.Sprintf("feedback %s has no thread %d", f.ID, message.Thread)}}
		}
		thread := &f.Threads[index]
		if len(thread.Messages) >= MaxMessages {
			return fmt.Errorf("%w: thread %d has %d messages, the most it may hold", ErrFull, thread.Number, MaxMessages)
		}
		if message.Image != nil {
			if err := s.store.adopt(f, message.Image.ID, "attachment", now); err != nil {
				return err
			}
		}
		status := message.Status
		if status == "" && message.Author == AuthorUser && thread.Status != StatusOpen {
			status = StatusOpen
		}
		if status != "" {
			thread.Status = status
		}
		thread.Messages = append(thread.Messages, Message{Number: len(thread.Messages) + 1, Author: message.Author, Name: message.Name, Body: message.Body, Status: status, Image: message.Image, CreatedAt: now})
		thread.UpdatedAt = now
		f.Project = project
		f.UpdatedAt = now
		changed = *thread
		return nil
	})
	if err != nil {
		return Feedback{}, Thread{}, err
	}
	return stored, changed, nil
}

// DeleteThread removes a thread of repository's feedback id, and its
// attachments; its number is never reused. A thread the feedback lacks is a
// Problems error.
func (s *Service) DeleteThread(repository, id string, number int) (Feedback, error) {
	now := s.now().UTC()
	var removed Thread
	stored, err := s.store.Update(repository, id, func(f *Feedback) error {
		index := slices.IndexFunc(f.Threads, func(thread Thread) bool { return thread.Number == number })
		if index < 0 {
			return Problems{{Field: "thread", Message: fmt.Sprintf("feedback %s has no thread %d", f.ID, number)}}
		}
		removed = f.Threads[index]
		f.Threads = slices.Delete(f.Threads, index, index+1)
		f.UpdatedAt = now
		return nil
	})
	if err == nil {
		for _, attachment := range removed.attachments() {
			if ValidAttachmentID(attachment.ID) {
				// No thread names it now; a sweep removes it if this fails.
				_ = os.Remove(s.store.AttachmentFile(repository, id, attachment.ID))
			}
		}
	}
	return stored, err
}

// Upload is a staged attachment and when it expires.
type Upload struct {
	Attachment
	ExpiresAt time.Time
}

// Stage checks and cleans a PNG (CleanPNG) and stages it for repository's
// next visual thread or message image. Errors wrap ErrInvalidImage for an image zero does not
// store.
func (s *Service) Stage(repository string, data []byte) (Upload, error) {
	if len(data) > MaxAttachmentBytes {
		return Upload{}, fmt.Errorf("%w: larger than %d bytes", ErrInvalidImage, MaxAttachmentBytes)
	}
	cleaned, width, height, err := CleanPNG(data)
	if err != nil {
		return Upload{}, err
	}
	now := s.now().UTC().Truncate(time.Second)
	id, err := s.store.Stage(repository, cleaned, now, s.newAttachmentID)
	if err != nil {
		return Upload{}, err
	}
	sum := sha256.Sum256(cleaned)
	attachment := Attachment{ID: id, MediaType: MediaTypePNG, Width: width, Height: height, Bytes: int64(len(cleaned)), SHA256: hex.EncodeToString(sum[:])}
	return Upload{Attachment: attachment, ExpiresAt: now.Add(StagedLifetime)}, nil
}

// Staged reads repository's upload attachment: its metadata, whether it is
// still live, and whether the repository has it at all.
func (s *Service) Staged(repository, attachment string) (Attachment, bool, bool) {
	return s.store.Staged(repository, attachment, s.now())
}

// HasAttachment reports whether feedback id of repository still holds
// attachment.
func (s *Service) HasAttachment(repository, id, attachment string) bool {
	return s.store.HasAttachment(repository, id, attachment)
}

// AttachmentFile returns the file of the attachment a thread of feedback f
// names, as its screenshot or a message's image, with its metadata, or
// ErrNotFound when no thread names it or its file is gone.
func (s *Service) AttachmentFile(f Feedback, attachment string) (string, Attachment, error) {
	metadata, ok := f.Attachment(attachment)
	if !ok || !s.store.HasAttachment(f.Repository, f.ID, attachment) {
		return "", Attachment{}, ErrNotFound
	}
	return s.store.AttachmentFile(f.Repository, f.ID, attachment), metadata, nil
}

// newAttachmentID is at- and ten random lowercase base32 characters.
func (s *Service) newAttachmentID() (string, error) {
	var random [8]byte
	if _, err := io.ReadFull(s.random, random[:]); err != nil {
		return "", err
	}
	value := binary.BigEndian.Uint64(random[:])
	id := make([]byte, 0, 13)
	id = append(id, "at-"...)
	for range 10 {
		id = append(id, idAlphabet[value&31])
		value >>= 5
	}
	return string(id), nil
}

// newID is fb- and six random lowercase base32 characters.
func (s *Service) newID() (string, error) {
	var random [4]byte
	if _, err := io.ReadFull(s.random, random[:]); err != nil {
		return "", err
	}
	value := binary.BigEndian.Uint32(random[:])
	id := make([]byte, 0, 9)
	id = append(id, "fb-"...)
	for range 6 {
		id = append(id, idAlphabet[value&31])
		value >>= 5
	}
	return string(id), nil
}
