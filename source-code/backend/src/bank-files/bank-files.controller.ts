import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Scope } from '../auth/factory-scope';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import { RequirePermission, RequirePermissionLevel } from '../auth/permissions';
import { BankFilesService } from './bank-files.service';
import {
  AddByHandDto,
  BankFileReasonDto,
  BankFileScopeDto,
  CreateBankFileDto,
  DownloadBankFileDto,
  LeaveOutDto,
  SetStartMonthDto,
} from './dto/bank-file.dto';

type AuthedRequest = Request & { user: PortalPrincipal };

/**
 * Bank payment files (Bank-File-Addendum). By default the Administrator makes, downloads and
 * asks to cancel them (`bankFiles`), and a Manager sees them and decides a cancel
 * (`bankFilesCancel`).
 */
@Scope('factory', 'bank-files')
@Controller('bank-files')
@UseGuards(JwtAuthGuard)
export class BankFilesController {
  constructor(private readonly bankFiles: BankFilesService) {}

  @RequirePermission('bankFiles')
  @Get()
  list(@Req() req: AuthedRequest) {
    return this.bankFiles.list(req.user);
  }

  // Static segments before `:id`, so they aren't swallowed by it.

  /** What a new file would hold, and who is left out and why. */
  @RequirePermissionLevel('edit', 'bankFiles')
  @Get('preview')
  preview(@Req() req: AuthedRequest, @Query() q: BankFileScopeDto) {
    return this.bankFiles.preview(req.user, q.type, q.month);
  }

  @RequirePermission('bankFiles')
  @Get('settings')
  settings(@Req() req: AuthedRequest) {
    return this.bankFiles.settings(req.user);
  }

  @RequirePermissionLevel('approve', 'bankFiles')
  @Put('settings')
  setStartMonth(@Req() req: AuthedRequest, @Body() dto: SetStartMonthDto) {
    return this.bankFiles.setStartMonth(req.user, dto.startMonth, dto.reason);
  }

  @RequirePermissionLevel('edit', 'bankFiles')
  @Post('left-out')
  @HttpCode(204)
  leaveOut(@Req() req: AuthedRequest, @Body() dto: LeaveOutDto) {
    return this.bankFiles.leaveOut(req.user, dto);
  }

  @RequirePermissionLevel('edit', 'bankFiles')
  @Post('left-out/:leftOutId/put-back')
  @HttpCode(204)
  putBack(
    @Req() req: AuthedRequest,
    @Param('leftOutId', ParseIntPipe) id: number,
  ) {
    return this.bankFiles.putBack(req.user, id);
  }

  /** For an old payment whose method wasn't recorded: someone checked it still has to be paid. */
  @RequirePermissionLevel('approve', 'bankFiles')
  @Post('added')
  @HttpCode(204)
  addByHand(@Req() req: AuthedRequest, @Body() dto: AddByHandDto) {
    return this.bankFiles.addByHand(req.user, dto);
  }

  @RequirePermissionLevel('approve', 'bankFiles')
  @Post('added/:addedId/undo')
  @HttpCode(204)
  undoAdd(
    @Req() req: AuthedRequest,
    @Param('addedId', ParseIntPipe) id: number,
  ) {
    return this.bankFiles.undoAdd(req.user, id);
  }

  @RequirePermissionLevel('edit', 'bankFiles')
  @Post()
  create(@Req() req: AuthedRequest, @Body() dto: CreateBankFileDto) {
    return this.bankFiles.create(req.user, dto);
  }

  @RequirePermission('bankFiles')
  @Get(':id')
  detail(@Req() req: AuthedRequest, @Param('id', ParseIntPipe) id: number) {
    return this.bankFiles.detail(req.user, id);
  }

  /** A POST, because it is recorded: who downloaded the file, and when. */
  @RequirePermissionLevel('edit', 'bankFiles')
  @Post(':id/download')
  @HttpCode(200)
  async download(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DownloadBankFileDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.bankFiles.download(req.user, id, dto.format);
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.content, {
      type: file.contentType,
      disposition: `attachment; filename="${file.fileName}"`,
      length: file.content.length,
    });
  }

  @RequirePermissionLevel('edit', 'bankFiles')
  @Post(':id/cancel-request')
  @HttpCode(200)
  requestCancel(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BankFileReasonDto,
  ) {
    return this.bankFiles.requestCancel(req.user, id, dto.reason);
  }

  @RequirePermissionLevel('approve', 'bankFilesCancel')
  @Post(':id/cancel-confirm')
  @HttpCode(200)
  confirmCancel(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bankFiles.decideCancel(req.user, id);
  }

  @RequirePermissionLevel('approve', 'bankFilesCancel')
  @Post(':id/cancel-refuse')
  @HttpCode(200)
  refuseCancel(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BankFileReasonDto,
  ) {
    return this.bankFiles.decideCancel(req.user, id, dto.reason);
  }
}
