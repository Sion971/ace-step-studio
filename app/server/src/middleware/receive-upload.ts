// middleware/receive-upload.ts
//
// A file sent by the page, received by multer: a file too big or of the wrong kind is answered with the reason. multer hands its
// refusals to the server's last resort, which only says "Internal server error".
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export function receiveUpload(upload: (limits: { fileSize: number }) => RequestHandler, maxMb: number): RequestHandler {
  const receive = upload({ fileSize: maxMb * 1024 * 1024 });
  return (req: Request, res: Response, next: NextFunction) => {
    void receive(req, res, (err?: any) => {
      if (!err) next();
      else if (err.code === 'LIMIT_FILE_SIZE') res.status(413).json({ error: `This file is too big: ${maxMb} MB at most`, code: 'file_too_big' });
      else if (err.code === 'LIMIT_UNEXPECTED_FILE') res.status(400).json({ error: 'Too many files at once' });
      else if (err.refused) res.status(415).json({ error: err.message, code: err.refused });
      else if (err.code && err.name !== 'MulterError') next(err); // the disk, not the file sent
      else res.status(400).json({ error: err.message || 'Upload failed' });
    });
  };
}
