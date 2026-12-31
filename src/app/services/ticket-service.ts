import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

// ---------- MODEL ----------
export type TicketStatus = 'IN_PROGRESS' | 'AWAITING_REPLY' | 'RESOLVED';

export interface Ticket {
  id: number;
  subject: string;
  status: TicketStatus;
}

export interface SupportContact {
  enabled: boolean;
  available: boolean;
  phone: string | null;
  message?: string;
}

interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  IN_PROGRESS: 'In-progress',
  AWAITING_REPLY: 'Awaiting your reply',
  RESOLVED: 'Resolved',
};

export const TICKET_STATUS_CLASS: Record<TicketStatus, string> = {
  IN_PROGRESS: 'bg-[#F5B83D] text-white',
  AWAITING_REPLY: 'bg-[#8B5CF6] text-white',
  RESOLVED: 'bg-[#62B9C4] text-white',
};

// ---------- SERVICE ----------
@Injectable({ providedIn: 'root' })
export class TicketService {
  // Local backend. Matha services-la use panra base URL (environment) irundha adhaye podunga.
  private base = 'http://localhost:8081/api/learner/support';

  constructor(private http: HttpClient) {}

  getTickets(): Observable<Ticket[]> {
    return this.http.get<ApiResponse<Ticket[]>>(`${this.base}/tickets`).pipe(map((r) => r.data));
  }

  getSupportContact(): Observable<SupportContact> {
    return this.http.get<ApiResponse<SupportContact>>(`${this.base}/contact`).pipe(map((r) => r.data));
  }

  createTicket(subject: string, description: string, file: File | null, clientRequestId: string): Observable<Ticket> {
    const fd = new FormData();
    fd.append('subject', subject.trim());
    fd.append('description', description.trim());
    fd.append('clientRequestId', clientRequestId);
    if (file) fd.append('file', file, file.name);
    return this.http.post<ApiResponse<Ticket>>(`${this.base}/tickets`, fd).pipe(map((r) => r.data));
  }
}
