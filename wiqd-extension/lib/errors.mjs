/** Exit codes shared with the wiqd CLI contract. */
export const EXIT = Object.freeze({ OK: 0, USER: 1, CONFIG: 2 });

/**
 * An error that maps onto wiqd's structured upstream error envelope.
 * `exitCode` 1 = bad input or upstream failure, 2 = configuration problem.
 */
export class AlmanacError extends Error {
  constructor(code, message, { exitCode = EXIT.USER, details = [], remediation = [], data = {} } = {}) {
    super(message);
    this.name = 'AlmanacError';
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
    this.remediation = remediation;
    this.data = data;
  }
}

/** Serializes an error as the `{ wiqdError }` document the wiqd host renders. */
export function toWiqdErrorDocument(error) {
  return {
    wiqdError: {
      code: error.code,
      message: error.message,
      details: error.details,
      remediation: error.remediation,
      data: error.data
    }
  };
}
