import {describe, it, expect, vi} from 'vitest';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AiLogSampleBanner} from '../src/features/ai/components/AiLogPage';

describe('1. AiLogPage sample banner (AiLogSampleBanner)', () => {
  it('displays warning banner with correct count N and "Tải toàn bộ 30 ngày" button when cursor is present', () => {
    const onFetchAll = vi.fn();
    const markup = renderToStaticMarkup(
      React.createElement(AiLogSampleBanner, {
        count: 50,
        cursor: '1700000000000_chapter:00000000-0000-4000-8000-000000000001',
        onFetchAll,
        loading: false,
      })
    );

    expect(markup).toContain('Thống kê dựa trên 50 sự kiện gần nhất đã tải.');
    expect(markup).toContain('Tải toàn bộ 30 ngày');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('class="ai-log-sample-banner"');
  });

  it('hides warning banner completely when cursor is null (entire log loaded)', () => {
    const onFetchAll = vi.fn();
    const markup = renderToStaticMarkup(
      React.createElement(AiLogSampleBanner, {
        count: 120,
        cursor: null,
        onFetchAll,
        loading: false,
      })
    );

    expect(markup).toBe('');
    expect(markup).not.toContain('ai-log-sample-banner');
    expect(markup).not.toContain('Thống kê dựa trên');
  });

  it('hides warning banner when cursor is undefined', () => {
    const onFetchAll = vi.fn();
    const markup = renderToStaticMarkup(
      React.createElement(AiLogSampleBanner, {
        count: 50,
        cursor: undefined,
        onFetchAll,
        loading: false,
      })
    );

    expect(markup).toBe('');
  });
});
