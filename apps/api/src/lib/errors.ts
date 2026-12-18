export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new HttpError(404, `${what} not found`, "not_found");
export const forbidden = (msg = "Forbidden") => new HttpError(403, msg, "forbidden");
export const badRequest = (msg: string) => new HttpError(400, msg, "bad_request");
export const paymentRequired = (msg = "Not enough credits") =>
  new HttpError(402, msg, "insufficient_credits");
