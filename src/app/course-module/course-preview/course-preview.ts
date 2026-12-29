import { Location } from '@angular/common';
import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { Course } from '../course.model';
import { Section, SectionManagementService, SubSection } from '../../services/Section-management.service';
import { CourseProgress, SectionProgressService, SectionProgressStatus } from '../../services/section-progress.service';
import { activityOrderKey, applyActivityOrder, readActivityOrder } from '../activity-order';

type ViewMode = 'desktop' | 'tablet' | 'mobile';

/** Extra space below the root (px). The root has pb-5 (20px), same as Course List; raise this only if the admin layout adds its own bottom padding. */
const BOTTOM_GAP = 0;
const MIN_HEIGHT = 520;
const DESKTOP_MIN_WIDTH = 1024;
/** Circumference of the progress ring (circle r = 9.5). */
const RING_LENGTH = 2 * Math.PI * 9.5;

const GENERIC_ERROR = 'Unable to load the course sections. Please try again.';

@Component({
  selector: 'app-course-preview',
  imports: [],
  host: { class: 'block' },
  templateUrl: './course-preview.html',
  styleUrl: './course-preview.css',
})
export class CoursePreview implements OnInit, AfterViewInit {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly sectionService = inject(SectionManagementService);
  private readonly progressService = inject(SectionProgressService);
  private readonly destroyRef = inject(DestroyRef);

  readonly course = signal<Course | null>(null);
  readonly sections = signal<Section[]>([]);
  /** Learner progress (null / tracked = false for admins and instructors: no progress shown). */
  readonly progress = signal<CourseProgress | null>(null);
  readonly showProgress = computed(() => this.progress()?.tracked === true);
  readonly loading = signal(false);
  readonly error = signal('');

  /** Open module id. undefined = automatic (current module), null = all closed. */
  private readonly expandedId = signal<Section['id'] | null | undefined>(undefined);

  /** Module opened by default: the one in progress, else the first one that has sub modules. */
  private readonly defaultExpandedId = computed(() => {
    const withSubs = this.sections().filter(s => this.subSectionsOf(s).length && !this.isLocked(s));
    const current = withSubs.find(s => this.percentOf(s) > 0 && this.percentOf(s) < 100);
    return (current ?? withSubs[0])?.id ?? null;
  });

  // toolbar state
  readonly readingMode = signal(false);
  readonly viewMode = signal<ViewMode>('desktop');
  readonly isFullscreen = signal(false);

  /** Height that makes the card fill the content area (null = natural height, page may scroll). */
  readonly fitHeight = signal<number | null>(null);

  /** Page background colour of the admin layout (so the toolbar notch blends in). */
  readonly pageBg = signal('#f6f6f6');

  readonly stacked = computed(() => this.viewMode() !== 'desktop');
  readonly moduleCount = computed(() => this.sections().length.toString().padStart(2, '0'));
  readonly frameWidthClass = computed(() => {
    switch (this.viewMode()) {
      case 'tablet':
        return 'max-w-[820px]';
      case 'mobile':
        return 'max-w-[400px]';
      default:
        return 'h-full max-w-none';
    }
  });

  ngOnInit(): void {
    // The Organize screen stores the course here before navigating (see openPreviewPage()).
    // sessionStorage also survives a refresh of the preview page.
    const courseId = Number(this.route.snapshot.paramMap.get('courseId'));
    this.course.set(this.readStoredCourse(courseId));
    if (this.course()) this.loadSections();
  }

  ngAfterViewInit(): void {
    // wait one tick so the admin layout (sidebar / header) has finished laying out
    this.pageBg.set(this.detectPageBg());
    setTimeout(() => this.updateFit());
    setTimeout(() => this.updateFit(), 200); // second pass once the layout / fonts have settled
  }

  /** First non-transparent background colour found walking up from this component. */
  private detectPageBg(): string {
    let el: HTMLElement | null = this.host.nativeElement.parentElement;
    while (el) {
      const bg = getComputedStyle(el).backgroundColor;
      if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg;
      el = el.parentElement;
    }
    return '#f6f6f6';
  }

  /** Bottom padding / margin / border of every ancestor - this space must not push the page past the viewport. */
  private ancestorsBottomSpace(): number {
    let total = 0;
    let el: HTMLElement | null = this.host.nativeElement.parentElement;
    while (el) {
      const cs = getComputedStyle(el);
      total +=
        (parseFloat(cs.paddingBottom) || 0) +
        (parseFloat(cs.marginBottom) || 0) +
        (parseFloat(cs.borderBottomWidth) || 0);
      el = el.parentElement;
    }
    return total;
  }

  /** Fills the space under the admin header so the page itself never scrolls; only the module list does. */
  @HostListener('window:resize')
  updateFit(): void {
    if (this.stacked() || window.innerWidth < DESKTOP_MIN_WIDTH) {
      this.fitHeight.set(null);
      return;
    }
    const top = this.host.nativeElement.getBoundingClientRect().top + window.scrollY;
    const available = window.innerHeight - top - this.ancestorsBottomSpace() - BOTTOM_GAP - 1;
    this.fitHeight.set(Math.max(MIN_HEIGHT, Math.floor(available)));
  }

  // ---------- data ----------

  loadSections(): void {
    const course = this.course();
    if (!course) return;
    this.loading.set(true);
    this.error.set('');
    this.sectionService
      .getSections(course.id, true)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: list => {
          this.sections.set([...list].sort((a, b) => a.sectionOrder - b.sectionOrder));
          this.loading.set(false);
          this.loadProgress();
        },
        error: (err: unknown) => {
          this.loading.set(false);
          this.error.set(err instanceof Error && err.message ? err.message : GENERIC_ERROR);
        },
      });
  }

  /** Rings are a nice-to-have: if this call fails the module list still works. */
  private loadProgress(): void {
    const course = this.course();
    if (!course) return;
    this.progressService
      .getProgress(course.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: p => this.progress.set(p),
        error: () => this.progress.set(null),
      });
  }

  // ---------- sub modules ----------

  subSectionsOf(section: Section): SubSection[] {
    const all = section.subSections ?? [];
    // same order as the content viewer: e-books / multimedia (dragged order), then question banks
    const content = applyActivityOrder(
      all.filter(s => s.type !== 'QUIZ'),
      s => activityOrderKey(s.type === 'EBOOK' ? 'Ebook' : 'Multimedia', s.id),
      readActivityOrder(section.id),
    );
    return [...content, ...all.filter(s => s.type === 'QUIZ')];
  }

  /** 0-100 of one sub module (learners). */
  subPercent(sub: SubSection): number {
    return this.progress()?.items.find(i => i.itemType === sub.type && i.itemId === sub.id)?.percent ?? 0;
  }

  isExpanded(section: Section): boolean {
    const id = this.expandedId();
    return (id === undefined ? this.defaultExpandedId() : id) === section.id;
  }

  toggleExpanded(section: Section, event: Event): void {
    event.stopPropagation(); // don't open the module
    this.expandedId.set(this.isExpanded(section) ? null : section.id);
  }

  // ---------- progress ----------

  /** NOT_STARTED when the learner has no row for this module yet. */
  statusOf(section: Section): SectionProgressStatus {
    return this.progress()?.sections.find(i => i.sectionId === section.id)?.status ?? 'NOT_STARTED';
  }

  /** A module opens only after the previous module is completed (learners only). */
  isLocked(section: Section): boolean {
    return this.progress()?.sections.find(i => i.sectionId === section.id)?.locked === true;
  }

  /** The module before this one (for the "Complete Module 01 to unlock" hint). */
  previousModuleLabel(section: Section): string {
    const list = this.sections();
    const previous = list[list.findIndex(s => s.id === section.id) - 1];
    return previous ? previous.sectionOrder.toString().padStart(2, '0') : '';
  }

  /** 0-100 for the ring. */
  percentOf(section: Section): number {
    const value = this.progress()?.sections.find(i => i.sectionId === section.id)?.percent ?? 0;
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  /** SVG stroke-dasharray that fills `percent` % of the ring. */
  ringDash(section: Section): string {
    return `${((RING_LENGTH * this.percentOf(section)) / 100).toFixed(2)} ${RING_LENGTH.toFixed(2)}`;
  }

  statusLabel(section: Section): string {
    if (this.isLocked(section)) return `Locked - complete module ${this.previousModuleLabel(section)} first`;
    const percent = this.percentOf(section);
    if (percent >= 100) return 'Completed';
    return percent > 0 ? `${percent}% completed` : 'Not started';
  }

  private readStoredCourse(courseId: number): Course | null {
    try {
      const raw = sessionStorage.getItem(`course-preview:${courseId}`);
      return raw ? (JSON.parse(raw) as Course) : null;
    } catch {
      return null;
    }
  }

  // ---------- navigation ----------

  /** Clicking a module row opens the content viewer (E-Book / Multimedia / Question Banks) for that section. */
  openSection(section: Section, sub?: SubSection): void {
    const course = this.course();
    if (!course || this.isLocked(section)) return;
    void this.router.navigate([
      '/admin-dashboard',
      'courses',
      course.id,
      'sections',
      section.id,
      'content',
    ], { queryParams: sub ? { tab: `${{ EBOOK: 'eb', MULTIMEDIA: 'mm', QUIZ: 'qb' }[sub.type]}-${sub.id}` } : {} });
  }

  // ---------- display helpers (same logic as Organize) ----------

  thumbnail(): string | null {
    const raw = (this.course() as (Course & { thumbnailUrl?: string | null }) | null)?.thumbnailUrl;
    if (!raw) return null;
    return /^https?:\/\//i.test(raw)
      ? raw
      : `${environment.apiBaseUrl}${raw.startsWith('/') ? '' : '/'}${raw}`;
  }

  instructorInitial(): string {
    return (this.course()?.instructorName ?? '').trim().charAt(0);
  }

  // ---------- toolbar ----------

  toggleReadingMode(): void {
    this.readingMode.update(v => !v);
  }

  setViewMode(event: Event): void {
    this.viewMode.set((event.target as HTMLSelectElement).value as ViewMode);
    this.updateFit();
  }

  toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen.set(!!document.fullscreenElement);
    setTimeout(() => this.updateFit());
  }

  back(): void {
    this.location.back();
  }
}