export type GradeTab = 'course' | 'learner';

// backend: GradebookDto (null = no data yet, shown as "-")
export interface CourseRow {
  courseId: number;
  assignmentId: number;
  courseName: string;
  courseCode: string;
  assignmentName: string;
  type: string;
  averageScore: number | null;
}

export interface LearnerRow {
  learnerId: number;
  learnerName: string;
  examsAttempted: number;
  assignmentsAttempted: number | null;
  averageScore: number | null;
  certificatesIssued: number;
}

/** table rows with a common id */
export type CourseGrade = CourseRow & { id: number };
export type LearnerGrade = LearnerRow & { id: number };

export interface CourseOverview {
  courseName: string;
  courseCode: string;
  assignmentName: string;
  type: string;
  attempts: number;
  passed: number;
  notPassed: number;
  notAttempted: number;
  completed: number;
  inProgress: number;
}

export interface GradePoint {
  courseName: string;
  assignmentName: string;
  points: number;
  maxPoints: number;
  percentage: number;
}

export interface LearnerOverview {
  learnerName: string;
  passed: number;
  notPassed: number;
  grades: GradePoint[];
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data?: T;
}

export interface ChartItem {
  label: string;
  value: number;   // drives the size
  display: string; // text shown to the user
  color: string;
}

export interface ChartData {
  donut: ChartItem[];
  bubbles: ChartItem[]; // order: top-left, centre (big), bottom-left
  grades?: GradePoint[]; // learner popup list
}

export type FilterField = 'courseName' | 'courseCode' | 'assignmentName' | 'type';
export interface CourseFilter { field: FilterField; value: string; }

export type LearnerSort = '' | 'oldest' | 'newest' | 'az' | 'za';