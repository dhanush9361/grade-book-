import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { environment } from '../../environments/environment';
import { ApiResponse } from '../course-module/course.model';

/** Mirrors QuickNoteDto.Response on the backend. */
export interface QuickNote {
  id: string;
  sectionId: number | null;
  text: string;
  /** epoch ms */
  updatedAt: number;
}

/** The signed-in user's private notes of one course. */
@Injectable({ providedIn: 'root' })
export class QuickNotesService {
  private readonly http = inject(HttpClient);

  private url(courseId: number): string {
    return `${environment.apiBaseUrl}/api/courses/${courseId}/notes`;
  }

  list(courseId: number): Observable<QuickNote[]> {
    return this.http.get<ApiResponse<QuickNote[]>>(this.url(courseId)).pipe(map((res) => res.data));
  }

  /** Creates the note, or replaces its text if it already exists. */
  save(courseId: number, note: QuickNote): Observable<unknown> {
    return this.http.put(`${this.url(courseId)}/${note.id}`, {
      text: note.text,
      sectionId: note.sectionId,
    });
  }

  remove(courseId: number, noteId: string): Observable<unknown> {
    return this.http.delete(`${this.url(courseId)}/${noteId}`);
  }
}