import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { finalize, map } from 'rxjs/operators';

import { ChartData, ChartItem, CourseFilter, CourseGrade, CourseOverview, FilterField, GradeTab, LearnerGrade, LearnerOverview, LearnerSort } from '../models/grading.models';
import { GradingService } from '../services/grading.service';

@Component({
  selector: 'app-grading-results',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './grading-results.html',
})
export class GradingResultsComponent implements OnInit, OnDestroy {
  activeTab: GradeTab = 'course'; // default tab (user story)

  courses: CourseGrade[] = [];
  learners: LearnerGrade[] = [];
  loading = false;
  error = '';
  toast = '';

  // no search / filter / sort by default
  search: Record<GradeTab, string> = { course: '', learner: '' };
  filter: CourseFilter | null = null;
  sort: LearnerSort = '';
  includeUnenrolled = false;

  selectedCourseId: number | null = null;
  selectedLearnerId: number | null = null;
  courseChart: ChartData | null = null;
  learnerChart: ChartData | null = null;

  busy: '' | 'export' | 'exportAll' | 'report' = '';

  popupOpen = false;
  popupTab: GradeTab = 'course';
  popupDetails: { label: string; value: string }[] = [];
  popupChart: ChartData | null = null;
  popupError = '';
  previewLoadingId: number | null = null;
  private popupId = 0;

  menuOpen = false;
  openField: FilterField | null = null;

  readonly filterFields: { key: FilterField; label: string }[] = [
    { key: 'courseName', label: 'Course Name' },
    { key: 'courseCode', label: 'Course Code' },
    { key: 'assignmentName', label: 'Assignment Name' },
    { key: 'type', label: 'Type' },
  ];

  readonly sortOptions: { key: LearnerSort; label: string }[] = [
    { key: 'oldest', label: 'Older to Recent enrollments' },
    { key: 'newest', label: 'Recent to Older enrollments' },
    { key: 'az', label: '(A-Z) Ascending' },
    { key: 'za', label: '(Z-A) Descending' },
  ];

  valuesFor(field: FilterField): string[] {
    return [...new Set(this.courses.map(c => String(c[field])))].sort();
  }

  applyFilter(field: FilterField, value: string): void {
    this.filter = { field, value };
    this.menuOpen = false;
    this.syncSelection();
  }

  applySort(sort: LearnerSort): void {
    this.sort = sort; // sorting is done by the backend
    this.menuOpen = false;
    this.load();
  }

  clearCriteria(): void {
    this.filter = null;
    this.sort = '';
    this.includeUnenrolled = false;
    this.menuOpen = false;
    if (this.activeTab === 'learner') this.load();
    else this.syncSelection();
  }

  onSearch(event: Event): void {
    this.search[this.activeTab] = (event.target as HTMLInputElement).value.slice(0, 100);
    this.syncSelection();
  }

  toggleUnenrolled(): void {
    this.includeUnenrolled = !this.includeUnenrolled;
    this.load();
  }

  @ViewChild('menu') menu?: ElementRef<HTMLElement>;

  @HostListener('document:click', ['$event'])
  closeOnOutsideClick(event: MouseEvent): void {
    if (this.menu && !event.composedPath().includes(this.menu.nativeElement)) this.menuOpen = false;
  }

  // ---------- donut chart ----------
  segments(items: ChartItem[]): { d: string; color: string; title: string }[] {
    const visible = items.filter(i => i.value > 0);
    const total = visible.reduce((sum, i) => sum + i.value, 0);
    let start = 0;
    return visible.map(item => {
      const sweep = (item.value / total) * 360;
      const d = this.path(start, start + Math.min(sweep, 359.9), visible.length > 1);
      start += sweep;
      return { d, color: item.color, title: `${item.label}: ${item.display}` };
    });
  }

  /** Ring segment; the round stroke join gives the soft corners of the design */
  private path(a0: number, a1: number, gap: boolean): string {
    const corner = 8;
    const outer = 100 - corner;
    const inner = 44 + corner;
    const mid = (a0 + a1) / 2;
    const inset = (r: number) => (gap ? (Math.asin((corner + 1.5) / r) * 180) / Math.PI : 0);
    const from = (r: number) => Math.min(a0 + inset(r), mid);
    const to = (r: number) => Math.max(a1 - inset(r), mid);
    const point = (r: number, deg: number) => {
      const rad = ((deg - 90) * Math.PI) / 180;
      return `${(100 + r * Math.cos(rad)).toFixed(2)} ${(100 + r * Math.sin(rad)).toFixed(2)}`;
    };
    const large = (r: number) => (to(r) - from(r) > 180 ? 1 : 0);
    return `M ${point(outer, from(outer))} A ${outer} ${outer} 0 ${large(outer)} 1 ${point(outer, to(outer))} ` +
           `L ${point(inner, to(inner))} A ${inner} ${inner} 0 ${large(inner)} 0 ${point(inner, from(inner))} Z`;
  }

  // fixed positions taken from the design: top-left, centre, bottom-left
  readonly layout = [
    { cx: 79, cy: 79, r: 79, tx: 58, ty: 70 },
    { cx: 181, cy: 183, r: 125, tx: 243, ty: 193 },
    { cx: 75, cy: 253, r: 66, tx: 61, ty: 277 },
  ];

  private listSubs = new Subscription();
  private downloadSub = new Subscription();
  private chartSub: Record<GradeTab, Subscription | undefined> = { course: undefined, learner: undefined };
  private previewSub?: Subscription;
  private toastTimer?: ReturnType<typeof setTimeout>;

  constructor(private grading: GradingService, private router: Router, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.listSubs.unsubscribe();
    this.downloadSub.unsubscribe();
    this.chartSub.course?.unsubscribe();
    this.chartSub.learner?.unsubscribe();
    this.previewSub?.unsubscribe();
    clearTimeout(this.toastTimer);
  }

  // ---------- data ----------
  load(): void {
    this.listSubs.unsubscribe();
    this.listSubs = new Subscription();
    this.error = '';
    this.loading = true;
    const tab = this.activeTab;
    const request: Observable<(CourseGrade | LearnerGrade)[]> =
      tab === 'course' ? this.grading.getCourseGrades() : this.grading.getLearnerGrades(this.sort, this.includeUnenrolled);

    this.listSubs.add(
      request.pipe(finalize(() => { this.loading = false; this.cdr.markForCheck(); })).subscribe({
        next: rows => {
          if (tab === 'course') this.courses = rows as CourseGrade[];
          else this.learners = rows as LearnerGrade[];
          if (rows.length) this.select(tab, rows[0].id);
        },
        error: e => { this.error = this.messageFor(e); this.cdr.markForCheck(); },
      }),
    );
  }

  changeTab(tab: GradeTab): void {
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.load();
  }

  get visibleCourses(): CourseGrade[] {
    const q = this.search.course.trim().toLowerCase();
    return this.courses.filter(c =>
      (!this.filter || String(c[this.filter.field]) === this.filter.value) &&
      (!q || [c.courseName, c.assignmentName, c.type, c.courseCode].some(v => v.toLowerCase().includes(q))),
    );
  }

  get visibleLearners(): LearnerGrade[] {
    const q = this.search.learner.trim().toLowerCase();
    return this.learners.filter(l => !q || l.learnerName.toLowerCase().includes(q));
  }

  get hasData(): boolean {
    return (this.activeTab === 'course' ? this.visibleCourses : this.visibleLearners).length > 0;
  }

  // ---------- side charts ----------
  select(tab: GradeTab, id: number): void {
    this.chartSub[tab]?.unsubscribe();
    if (tab === 'course') {
      this.selectedCourseId = id;
      this.chartSub.course = this.grading.getCourseOverview(id).subscribe({
        next: s => { this.courseChart = this.toCourseChart(s); this.cdr.markForCheck(); },
        error: e => { this.courseChart = null; this.showToast(this.messageFor(e)); },
      });
    } else {
      this.selectedLearnerId = id;
      this.chartSub.learner = this.grading.getLearnerOverview(id).subscribe({
        next: s => { this.learnerChart = this.toLearnerChart(s); this.cdr.markForCheck(); },
        error: e => { this.learnerChart = null; this.showToast(this.messageFor(e)); },
      });
    }
  }

  /** keeps the side charts on a row that is still visible after search / filter */
  syncSelection(): void {
    const rows = this.activeTab === 'course' ? this.visibleCourses : this.visibleLearners;
    const selected = this.activeTab === 'course' ? this.selectedCourseId : this.selectedLearnerId;
    if (rows.length && !rows.some(r => r.id === selected)) this.select(this.activeTab, rows[0].id);
  }

  private toCourseChart(o: CourseOverview): ChartData {
    const learners = o.completed + o.inProgress + o.notAttempted;
    const count = (label: string, value: number, color: string) => ({ label, value, color, display: `${value}` });
    const share = (label: string, value: number, color: string) =>
      ({ label, value, color, display: `${learners ? Math.round((value / learners) * 100) : 0}%` });
    return {
      donut: [count('Attempts', o.attempts, '#9F5CF5'), count('Passed', o.passed, '#F8C651'), count('Not Passed', o.notPassed, '#6E80E3')],
      bubbles: [share('In Progress', o.inProgress, '#8B3CF6'), share('Completed', o.completed, '#42ACC0'), share('Not Attempted', o.notAttempted, '#5E77E3')],
    };
  }

  private toLearnerChart(o: LearnerOverview): ChartData {
    const grades = o.grades ?? [];
    const points = grades.reduce((sum, g) => sum + g.points, 0);
    const max = grades.reduce((sum, g) => sum + g.maxPoints, 0);
    const percentage = max ? Math.round((points / max) * 100) : 0;
    return {
      donut: [
        { label: 'Passed', value: o.passed, display: `${o.passed}`, color: '#9F5CF5' },
        { label: 'Not Passed', value: o.notPassed, display: `${o.notPassed}`, color: '#F8C651' },
      ],
      bubbles: [
        { label: 'Points', value: points, display: `${points}`, color: '#8B3CF6' },
        { label: 'Percentage', value: percentage, display: `${percentage}%`, color: '#42ACC0' },
      ],
      grades,
    };
  }

  // ---------- preview popup ----------
  previewCourse(c: CourseGrade): void {
    this.openPopup('course', c.id, [
      { label: 'Course Name', value: c.courseName },
      { label: 'Course Code', value: c.courseCode },
      { label: 'Assignment Name', value: c.assignmentName },
      { label: 'Type', value: c.type },
    ]);
  }

  previewLearner(l: LearnerGrade): void {
    this.openPopup('learner', l.id, [{ label: 'Learner Name', value: l.learnerName }]);
  }

  private openPopup(tab: GradeTab, id: number, details: { label: string; value: string }[]): void {
    if (this.previewLoadingId !== null) return; // open only once
    this.popupTab = tab;
    this.popupDetails = details;
    this.popupOpen = true;
    this.loadPopup(tab, id);
  }

  loadPopup(tab = this.popupTab, id = this.popupId): void {
    this.popupId = id;
    this.popupChart = null;
    this.popupError = '';
    this.previewLoadingId = id;
    const request: Observable<ChartData> = tab === 'course'
      ? this.grading.getCourseOverview(id).pipe(map(s => this.toCourseChart(s)))
      : this.grading.getLearnerOverview(id).pipe(map(s => this.toLearnerChart(s)));
    this.previewSub?.unsubscribe();
    this.previewSub = request.pipe(finalize(() => { this.previewLoadingId = null; this.cdr.markForCheck(); })).subscribe({
      next: chart => { this.popupChart = chart; this.cdr.markForCheck(); },
      error: e => { this.popupError = this.messageFor(e); this.cdr.markForCheck(); },
    });
  }

  @HostListener('document:keydown.escape')
  closePopup(): void {
    this.previewSub?.unsubscribe(); // stops loading
    this.previewLoadingId = null;
    this.popupOpen = false;
  }

  // ---------- export / report ----------
  download(kind: 'export' | 'exportAll' | 'report'): void {
    if (this.busy || !this.hasData) return; // no duplicate requests
    const tab = this.activeTab;
    const query = { search: this.search[tab], filter: this.filter, sort: this.sort, includeUnenrolled: this.includeUnenrolled };
    const request = kind === 'report'
      ? this.grading.generateReport(tab, query)
      : this.grading.exportGrades(tab, query, kind === 'exportAll');
    const suffix = kind === 'report' ? 'report' : kind === 'exportAll' ? 'grades-all-attempts' : 'grades';

    this.busy = kind;
    this.downloadSub.add(
      request.pipe(finalize(() => { this.busy = ''; this.cdr.markForCheck(); })).subscribe({
        next: blob => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${tab}-wise-${suffix}.${kind === 'report' ? 'pdf' : 'xlsx'}`;
          a.click();
          URL.revokeObjectURL(url);
        },
        error: e => this.showToast(this.messageFor(e)),
      }),
    );
  }

  // ---------- errors ----------
  private messageFor(e: unknown): string {
    const status = e instanceof HttpErrorResponse ? e.status : -1;
    if (!navigator.onLine || status === 0) return 'Please check your internet connection and try again.';
    if (status === 401) {
      this.showToast('Your session has expired. Please log in again.');
      this.router.navigate(['/login']); // change to your login route
      return 'Your session has expired. Please log in again.';
    }
    if (status === 403) return 'You do not have access to these grades.';
    return 'Something went wrong. Please try again later.';
  }

  private showToast(message: string): void {
    this.toast = message;
    this.cdr.markForCheck();
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toast = ''; this.cdr.markForCheck(); }, 4000);
  }
}