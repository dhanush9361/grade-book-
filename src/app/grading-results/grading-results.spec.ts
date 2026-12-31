import { ComponentFixture, TestBed } from '@angular/core/testing';

import { GradingResults } from './grading-results';

describe('GradingResults', () => {
  let component: GradingResults;
  let fixture: ComponentFixture<GradingResults>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GradingResults],
    }).compileComponents();

    fixture = TestBed.createComponent(GradingResults);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
