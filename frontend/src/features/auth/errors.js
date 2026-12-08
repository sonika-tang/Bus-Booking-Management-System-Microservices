export class AccountCreatedLoginError extends Error {
  constructor(cause) {
    super('Your account was created, but we could not log you in.');
    this.name = 'AccountCreatedLoginError';
    this.cause = cause;
  }
}
