import { Pipe, PipeTransform } from '@angular/core';

@Pipe({ name: 'numberFormatter' })
export class NumberFormatterPipe implements PipeTransform {
    transform(value: number | string | null | undefined, ...args: unknown[]): string {
        // Blank cells (e.g. from an Excel import) arrive as null/'' — show nothing instead of throwing.
        if (value === null || value === undefined || value === '') return '';
        const n = Number(value);
        if (isNaN(n)) return '';
        return n.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
      }
}
