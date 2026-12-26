import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { AuthService } from '../auth/auth.service';
import { Scope } from '../auth/factory-scope';
import {
  AddPluckingRecordDto,
  AddWorkerDto,
  DayQuery,
  EditPluckingRecordDto,
  ReasonDto,
  RecordRangeQuery,
  ReportListQuery,
  ResubmitReportDto,
  SubmitReportDto,
  UpdateWorkerDto,
} from './dto/plucking.dto';
import type { EstateActor } from './plucking-access.service';
import { PluckingRecordsService } from './plucking-records.service';
import { PluckingReportsService } from './plucking-reports.service';

/**
 * The estate app's plucking screens (#219 daily records, #220 completion reports). Estate owners
 * and managers only; every call checks the estate (`PluckingAccessService`).
 */
@Scope('owner')
@Controller('mobile')
export class PluckingController {
  constructor(
    private readonly auth: AuthService,
    private readonly records: PluckingRecordsService,
    private readonly reports: PluckingReportsService,
  ) {}

  private actor(req: Request): Promise<EstateActor> {
    return this.auth.requireEstateSession(
      ExtractJwt.fromAuthHeaderAsBearerToken()(req),
    );
  }

  /* workers */

  @Get('estates/:estateId/workers')
  async workers(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
  ) {
    return this.records.listWorkers(await this.actor(req), estateId);
  }

  @Post('estates/:estateId/workers')
  async addWorker(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Body() dto: AddWorkerDto,
  ) {
    return this.records.addWorker(await this.actor(req), estateId, dto);
  }

  @Patch('estates/:estateId/workers/:workerId')
  async updateWorker(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Param('workerId', ParseIntPipe) workerId: number,
    @Body() dto: UpdateWorkerDto,
  ) {
    return this.records.updateWorker(
      await this.actor(req),
      estateId,
      workerId,
      dto,
    );
  }

  /* records */

  @Get('estates/:estateId/plucking-records')
  async listRecords(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Query() query: RecordRangeQuery,
  ) {
    return this.records.listRecords(await this.actor(req), estateId, query);
  }

  @Post('estates/:estateId/plucking-records')
  async addRecord(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Body() dto: AddPluckingRecordDto,
  ) {
    return this.records.addRecord(await this.actor(req), estateId, dto);
  }

  @Patch('estates/:estateId/plucking-records/:recordId')
  async editRecord(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Param('recordId', ParseIntPipe) recordId: number,
    @Body() dto: EditPluckingRecordDto,
  ) {
    return this.records.editRecord(
      await this.actor(req),
      estateId,
      recordId,
      dto,
    );
  }

  @Delete('estates/:estateId/plucking-records/:recordId')
  async deleteRecord(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Param('recordId', ParseIntPipe) recordId: number,
    @Body() dto: ReasonDto,
  ) {
    return this.records.deleteRecord(
      await this.actor(req),
      estateId,
      recordId,
      dto.reason,
    );
  }

  @Get('estates/:estateId/plucking-records/:recordId/history')
  async history(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Param('recordId', ParseIntPipe) recordId: number,
  ) {
    return this.records.history(await this.actor(req), estateId, recordId);
  }

  /* completion reports */

  @Get('estates/:estateId/plucking-reports/preview')
  async preview(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Query() query: DayQuery,
  ) {
    return this.reports.preview(await this.actor(req), estateId, query.date);
  }

  @Post('estates/:estateId/plucking-reports')
  async submit(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Body() dto: SubmitReportDto,
  ) {
    return this.reports.submit(await this.actor(req), estateId, dto);
  }

  @Get('estates/:estateId/plucking-reports')
  async estateReports(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
  ) {
    return this.reports.listForEstate(await this.actor(req), estateId);
  }

  @Post('estates/:estateId/plucking-reports/:reportId/resubmit')
  async resubmit(
    @Req() req: Request,
    @Param('estateId', ParseIntPipe) estateId: number,
    @Param('reportId', ParseIntPipe) reportId: number,
    @Body() dto: ResubmitReportDto,
  ) {
    return this.reports.resubmit(
      await this.actor(req),
      estateId,
      reportId,
      dto,
    );
  }

  @Get('plucking-reports')
  async ownerReports(@Req() req: Request, @Query() query: ReportListQuery) {
    return this.reports.listForOwner(await this.actor(req), query);
  }

  @Get('plucking-reports/:reportId')
  async report(
    @Req() req: Request,
    @Param('reportId', ParseIntPipe) reportId: number,
  ) {
    return this.reports.detail(await this.actor(req), reportId);
  }

  @Post('plucking-reports/:reportId/return')
  async returnReport(
    @Req() req: Request,
    @Param('reportId', ParseIntPipe) reportId: number,
    @Body() dto: ReasonDto,
  ) {
    return this.reports.returnReport(
      await this.actor(req),
      reportId,
      dto.reason,
    );
  }

  @Post('plucking-reports/:reportId/review')
  async review(
    @Req() req: Request,
    @Param('reportId', ParseIntPipe) reportId: number,
  ) {
    return this.reports.review(await this.actor(req), reportId);
  }
}
