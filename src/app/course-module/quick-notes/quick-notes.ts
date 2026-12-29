import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { EMPTY, Observable, Subject } from 'rxjs';
import { catchError, concatMap, tap } from 'rxjs/operators';

import { QuickNote as Note, QuickNotesService } from '../../services/quick-notes.service';

/** Wait this long after the last key press before sending a note to the server. */
const SAVE_DELAY_MS = 600;

/** Quick Notes card. Notes are saved on the server; localStorage only holds what could not be sent. */
@Component({
  selector: 'app-quick-notes',
  host: { class: 'flex min-h-[220px] flex-1 flex-col rounded-xl bg-white p-3 shadow-sm' },
  templateUrl: './quick-notes.html',
})
export class QuickNotes {
  private readonly api = inject(QuickNotesService);

  readonly courseId = input.required<number>();
  readonly sectionId = input<number | null>(null);

  readonly openId = signal<string | null>(null);
  readonly draft = signal('');
  readonly status = signal('');
  private readonly notes = signal<Note[]>([]);
  readonly sortedNotes = computed(() => [...this.notes()].sort((a, b) => b.updatedAt - a.updatedAt));

  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Requests run one after another, so an older save can never overwrite a newer one. */
  private readonly queue = new Subject<Observable<unknown>>();

  constructor() {
    this.queue
      .pipe(concatMap((request) => request.pipe(catchError(() => EMPTY))))
      .subscribe();

    effect(() => {
      const courseId = this.courseId();
      untracked(() => this.load(courseId));
    });

    // the panel is destroyed when the Sections column is hidden: send what is still waiting
    inject(DestroyRef).onDestroy(() => {
      [...this.timers.keys()].forEach((id) => this.flush(id));
      this.queue.complete();
    });
  }

  newNote(): void {
    this.openId.set(`${Date.now()}`);
    this.draft.set('');
    this.status.set('');
  }

  open(note: Note): void {
    this.openId.set(note.id);
    this.draft.set(note.text);
    this.status.set('');
  }

  close(): void {
    const id = this.openId();
    if (id !== null && this.timers.has(id)) this.flush(id);
    this.openId.set(null);
  }

  write(text: string): void {
    const id = this.openId();
    if (id === null) return;
    this.draft.set(text);

    const current = this.notes().find((note) => note.id === id);
    const others = this.notes().filter((note) => note.id !== id);
    const note: Note = {
      id,
      sectionId: current ? current.sectionId : this.sectionId(),
      text,
      updatedAt: Date.now(),
    };
    this.notes.set(text.trim() ? [note, ...others] : others);

    this.status.set('Saving…');
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(() => this.flush(id), SAVE_DELAY_MS));
  }

  remove(): void {
    const id = this.openId();
    if (id === null) return;
    if (this.draft().trim() && !confirm('Delete this note?')) return;
    this.notes.update((list) => list.filter((note) => note.id !== id));
    this.flush(id);
    this.openId.set(null);
  }

  title(note: Note): string {
    return note.text.trim().split('\n')[0];
  }

  preview(note: Note): string {
    return note.text.trim().split('\n').slice(1).join(' ').trim() || 'No additional text';
  }

  dateLabel(note: Note): string {
    return new Date(note.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  }

  /** Sends the latest state of one note: saved if it has text, deleted if not. */
  private flush(id: string): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const courseId = this.courseId();
    const note = this.notes().find((n) => n.id === id);
    if (!note) {
      this.writeLocal(courseId, this.readLocal(courseId).filter((n) => n.id !== id));
      this.send(this.api.remove(courseId, id));
      return;
    }
    this.send(this.api.save(courseId, note), {
      ok: () => this.writeLocal(courseId, this.readLocal(courseId).filter((n) => n.id !== id)),
      // keep a copy in this browser; it is uploaded the next time the notes open
      fail: () => this.writeLocal(courseId, [note, ...this.readLocal(courseId).filter((n) => n.id !== id)]),
    });
  }

  private send(request: Observable<unknown>, on?: { ok: () => void; fail: () => void }): void {
    this.queue.next(
      request.pipe(
        tap({
          next: () => {
            on?.ok();
            this.status.set('Saved');
          },
          error: () => {
            on?.fail();
            this.status.set('Could not save');
          },
        }),
      ),
    );
  }

  private load(courseId: number): void {
    const local = this.readLocal(courseId);
    this.notes.set(local);
    this.openId.set(null);
    this.status.set('');
    this.api.list(courseId).subscribe({
      next: (saved) => {
        const merged = new Map(saved.map((n) => [n.id, n]));
        // unsent / old browser-only notes, plus anything typed while the list was loading
        const newer = this.notes().filter((n) => {
          const server = merged.get(n.id);
          return !server || n.updatedAt > server.updatedAt;
        });
        newer.forEach((n) => merged.set(n.id, n));
        this.notes.set([...merged.values()]);
        newer.forEach((n) => this.flush(n.id));
      },
      error: () => this.status.set('Could not load notes'),
    });
  }

  private readLocal(courseId: number): Note[] {
    try {
      const saved = localStorage.getItem(`quick-notes-list:${courseId}`);
      if (saved) return JSON.parse(saved);

      // notes saved by the old version (one note per section)
      const old: Record<string, string> = JSON.parse(localStorage.getItem(`quick-notes:${courseId}`) ?? '{}');
      return Object.entries(old)
        .filter(([, text]) => text.trim())
        .map(([id, text]) => ({ id: `old-${id}`, sectionId: Number(id) || null, text, updatedAt: 0 }));
    } catch {
      return [];
    }
  }

  private writeLocal(courseId: number, notes: Note[]): void {
    try {
      localStorage.setItem(`quick-notes-list:${courseId}`, JSON.stringify(notes));
      localStorage.removeItem(`quick-notes:${courseId}`);
    } catch {
      // storage unavailable: nothing to back up to
    }
  }
}