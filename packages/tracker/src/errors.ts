export class ImportAbortedError extends Error {
  constructor() {
    super('Import aborted');
    this.name = 'ImportAbortedError';
  }
}
