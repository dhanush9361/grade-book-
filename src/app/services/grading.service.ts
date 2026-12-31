import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  ApiResponse, CourseFilter, CourseGrade, CourseOverview, CourseRow, GradeTab,
  LearnerGrade, LearnerOverview, LearnerRow, LearnerSort,
} from '../models/grading.models';

// change to your backend base URL (same as your other services)
const API = 'http://localhost:8081/api/gradebook';

export interface GradeQuery {
  search: string;
  filter: CourseFilter | null;
  sort: LearnerSort;
  includeUnenrolled: boolean;
}

@Injectable({ providedIn: 'root' })
export class GradingService {
  private http = inject(HttpClient);

  getCourseGrades(): Observable<CourseGrade[]> {
    return this.get<CourseRow[]>('/courses').pipe(
      map(rows => rows.map(r => ({ ...r, id: r.assignmentId }))),
    );
  }

  getLearnerGrades(sort: LearnerSort, includeUnenrolled: boolean): Observable<LearnerGrade[]> {
    let params = new HttpParams().set('includeUnenrolled', includeUnenrolled);
    if (sort) params = params.set('sort', sort === 'newest' ? 'recent' : sort);
    return this.get<LearnerRow[]>('/learners', params).pipe(
      map(rows => rows.map(r => ({ ...r, id: r.learnerId }))),
    );
  }

  getCourseOverview(assignmentId: number): Observable<CourseOverview> {
    return this.get<CourseOverview>(`/courses/${assignmentId}/overview`);
  }

  getLearnerOverview(learnerId: number): Observable<LearnerOverview> {
    return this.get<LearnerOverview>(`/learners/${learnerId}/overview`);
  }

  exportGrades(tab: GradeTab, query: GradeQuery, includeAttempts: boolean): Observable<Blob> {
    const params = this.params(tab, query).set('includeAttempts', includeAttempts);
    return this.http.get(`${API}/${tab}s/export`, { params, responseType: 'blob' });
  }

  generateReport(tab: GradeTab, query: GradeQuery): Observable<Blob> {
    return this.http.post(`${API}/${tab}s/report`, null, { params: this.params(tab, query), responseType: 'blob' });
  }

  private get<T>(path: string, params?: HttpParams): Observable<T> {
    return this.http.get<ApiResponse<T>>(`${API}${path}`, { params }).pipe(map(res => res.data as T));
  }

  /** sends what is on screen, so the file matches the table */
  private params(tab: GradeTab, q: GradeQuery): HttpParams {
    let params = new HttpParams();
    if (q.search.trim()) params = params.set('search', q.search.trim());
    if (tab === 'course') {
      if (q.filter) params = params.set(q.filter.field, q.filter.value);
    } else {
      params = params.set('includeUnenrolled', q.includeUnenrolled);
      if (q.sort) params = params.set('sort', q.sort === 'newest' ? 'recent' : q.sort);
    }
    return params;
  }
}