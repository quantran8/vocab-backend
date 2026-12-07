import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { ApiError } from '../../../common/http/api-error';
import { POLICY } from '../../../config/policy';
import { Tx } from '../../../db/db';
import { AudioStorage } from '../../custom-words/providers/audio-storage';
import { imageSize } from '../domain/image-size';
import { releaseProblems } from '../domain/puzzle-sets';
import { PictureBody, PictureParams, ReleaseBody } from '../dto/admin-puzzle-sets.schemas';
import { PictureRow, PuzzleSetsRepository } from '../repositories/puzzle-sets.repository';

const { image } = POLICY.puzzle;
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
export interface ImageUpload { buffer: Buffer; mimetype: string }

const asPicture = (p: PictureRow) => ({ picture: p.picture, pieces: p.pieces, order: p.pieceOrder, image: p.imageUrl, names: p.names });

/** Picture sets: drafted, drawn and named here, then released. A released set keeps its pieces and order for good. */
@Injectable()
export class AdminPuzzleSetsService {
  constructor(private readonly repository: PuzzleSetsRepository, private readonly storage: AudioStorage, private readonly clock: Clock) {}

  async list() {
    return { sets: (await this.repository.list()).map((s) => this.view(s)) };
  }

  async get(setId: string) {
    const [set] = await this.repository.list(setId);
    if (!set) throw new ApiError('NOT_FOUND', 'No such picture set');
    return this.view(set);
  }

  async create(id: string) {
    if (!await this.repository.createSet(id, this.clock.now())) throw new ApiError('DUPLICATE_CONTENT', 'This picture set exists');
    return this.get(id);
  }

  async remove(setId: string) {
    await this.repository.transaction(async (tx) => {
      const set = await this.lockedSet(tx, setId);
      if (set.releasedOn) throw new ApiError('CONTENT_LOCKED', 'A released set cannot be deleted');
      await this.repository.deleteSet(tx, setId);
    });
  }

  /** Release, reschedule or take back. Only a draft that is complete can be released; a set learners play stays released. */
  async release(setId: string, body: ReleaseBody) {
    await this.repository.transaction(async (tx) => {
      await this.lockedSet(tx, setId);
      const [set] = await this.repository.list(setId);
      if (set.inUse) throw new ApiError('CONTENT_LOCKED', 'Learners already play this set');
      const problems = releaseProblems(set.pictures.map(asPicture));
      if (body.releasedOn && problems.length > 0) throw new ApiError('PUBLICATION_INVALID', 'The set is not ready', { problems });
      await this.repository.setRelease(tx, setId, body.releasedOn, this.clock.now());
    });
    return this.get(setId);
  }

  /** On a released set only the names may change. */
  async putPicture({ setId, picture }: PictureParams, body: PictureBody) {
    await this.repository.transaction(async (tx) => {
      const set = await this.lockedSet(tx, setId);
      const current = await this.repository.picture(tx, setId, picture);
      if (set.releasedOn) {
        const same = current && current.pieces === body.pieces && current.pieceOrder.join() === body.order.join();
        if (!same) throw new ApiError('CONTENT_LOCKED', 'Pieces and order of a released set never change');
        const missing = releaseProblems([{ ...asPicture(current), picture: 1, names: body.names }]);
        if (missing.length > 0) throw new ApiError('PUBLICATION_INVALID', 'A released picture needs every name', { problems: missing });
      }
      await this.repository.upsertPicture(tx, { setId, picture, pieces: body.pieces, pieceOrder: body.order, names: body.names, imageUrl: current?.imageUrl ?? null }, this.clock.now());
    });
    return this.get(setId);
  }

  async deletePicture({ setId, picture }: PictureParams) {
    await this.repository.transaction(async (tx) => {
      const set = await this.lockedSet(tx, setId);
      if (set.releasedOn) throw new ApiError('CONTENT_LOCKED', 'A released set keeps its pictures');
      await this.repository.deletePicture(tx, setId, picture);
    });
    return this.get(setId);
  }

  /** Square JPEG or PNG. Keyed by content, so a new image never hides behind a cached old one. */
  async uploadImage({ setId, picture }: PictureParams, file: ImageUpload | undefined) {
    if (!file?.buffer.length) throw new ApiError('VALIDATION_FAILED', 'image: file is required');
    const extension = IMAGE_EXTENSIONS[file.mimetype];
    const size = extension ? imageSize(file.buffer) : null;
    if (!size) throw new ApiError('VALIDATION_FAILED', 'image: JPEG or PNG only');
    if (size.width !== size.height || size.width < image.minPixels) {
      throw new ApiError('VALIDATION_FAILED', `image: must be square and at least ${image.minPixels} px, got ${size.width}×${size.height}`);
    }
    const key = `puzzle/${setId}/${picture}-${createHash('sha256').update(file.buffer).digest('hex').slice(0, 16)}.${extension}`;
    // Checked before the upload, so a missing picture leaves nothing behind.
    await this.repository.transaction(async (tx) => {
      await this.lockedSet(tx, setId);
      if (!await this.repository.picture(tx, setId, picture)) throw new ApiError('NOT_FOUND', 'Create the picture first');
    });
    const url = await this.storage.upload(key, file.buffer, file.mimetype);
    await this.repository.transaction(async (tx) => {
      await this.lockedSet(tx, setId);
      const current = await this.repository.picture(tx, setId, picture);
      if (!current) throw new ApiError('NOT_FOUND', 'The picture was deleted');
      await this.repository.upsertPicture(tx, { ...current, imageUrl: url }, this.clock.now());
    });
    return this.get(setId);
  }

  private async lockedSet(tx: Tx, setId: string) {
    const set = await this.repository.lockSet(tx, setId);
    if (!set) throw new ApiError('NOT_FOUND', 'No such picture set');
    return set;
  }

  private view(set: Awaited<ReturnType<PuzzleSetsRepository['list']>>[number]) {
    return {
      id: set.id,
      releasedOn: set.releasedOn,
      inUse: set.inUse,
      /** Learners with a turn or a piece in the set. */
      learners: set.learners,
      pieceCount: set.pictures.reduce((sum, p) => sum + p.pieces, 0),
      pictures: set.pictures.map(({ setId: _setId, pieceOrder, ...p }) => ({ ...p, order: pieceOrder })),
      /** Empty when the set can be released. */
      problems: releaseProblems(set.pictures.map(asPicture)),
    };
  }
}
