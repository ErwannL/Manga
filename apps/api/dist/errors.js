export class AppError extends Error {
    statusCode;
    code;
    constructor(statusCode, code, message) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.name = 'AppError';
    }
}
export class EmailTakenError extends Error {
    constructor() {
        super('email already registered');
        this.name = 'EmailTakenError';
    }
}
//# sourceMappingURL=errors.js.map