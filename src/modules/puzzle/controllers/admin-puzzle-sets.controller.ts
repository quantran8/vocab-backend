import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-fastify/multipart';
import { AdminOnly } from '../../../common/auth/auth.decorators';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { POLICY } from '../../../config/policy';
import {
  CreateSetBody, createSetSchema, PictureBody, PictureParams, pictureParamsSchema, pictureSchema, ReleaseBody, releaseSchema, setIdSchema,
} from '../dto/admin-puzzle-sets.schemas';
import { AdminPuzzleSetsService, ImageUpload } from '../services/admin-puzzle-sets.service';

@AdminOnly()
@Controller('admin/puzzle-sets')
export class AdminPuzzleSetsController {
  constructor(private readonly sets: AdminPuzzleSetsService) {}

  @Get()
  list() {
    return this.sets.list();
  }

  @Post()
  create(@Body(new ZodPipe(createSetSchema)) body: CreateSetBody) {
    return this.sets.create(body.id);
  }

  @Get(':setId')
  get(@Param('setId', new ZodPipe(setIdSchema)) setId: string) {
    return this.sets.get(setId);
  }

  @Delete(':setId')
  @HttpCode(204)
  async remove(@Param('setId', new ZodPipe(setIdSchema)) setId: string) {
    await this.sets.remove(setId);
  }

  @Put(':setId/release')
  release(@Param('setId', new ZodPipe(setIdSchema)) setId: string, @Body(new ZodPipe(releaseSchema)) body: ReleaseBody) {
    return this.sets.release(setId, body);
  }

  @Put(':setId/pictures/:picture')
  putPicture(@Param(new ZodPipe(pictureParamsSchema)) params: PictureParams, @Body(new ZodPipe(pictureSchema)) body: PictureBody) {
    return this.sets.putPicture(params, body);
  }

  @Delete(':setId/pictures/:picture')
  deletePicture(@Param(new ZodPipe(pictureParamsSchema)) params: PictureParams) {
    return this.sets.deletePicture(params);
  }

  /** Multipart field `image`: a square JPEG or PNG of at least 2048 px. */
  @Post(':setId/pictures/:picture/image')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: POLICY.puzzle.image.maxBytes } }))
  uploadImage(@Param(new ZodPipe(pictureParamsSchema)) params: PictureParams, @UploadedFile() image?: ImageUpload) {
    return this.sets.uploadImage(params, image);
  }
}
