import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AgentJwtGuard } from '../../auth/agent-jwt.guard';
import type { AgentJwtPayload } from '../../auth/jwt-payload.interface';
import { RejectCollectionRequestDto } from './dto/reject-collection-request.dto';
import { CollectCollectionRequestDto } from './dto/collect-collection-request.dto';
import { CancelCollectionRequestDto } from './dto/cancel-collection-request.dto';
import { CollectionRequestAgentService } from './collection-request-agent.service';
import { Scope } from '../../auth/factory-scope';

type AgentRequest = Request & { user: AgentJwtPayload };

@Scope('agent', 'dispatch')
@Controller('dispatch/me/collection-requests')
@UseGuards(AgentJwtGuard)
export class CollectionRequestAgentController {
  constructor(private readonly requests: CollectionRequestAgentService) {}

  private uid(req: AgentRequest): number {
    return Number(req.user.sub);
  }

  @Get()
  list(@Req() req: AgentRequest) {
    return this.requests.listForAgent(this.uid(req));
  }

  @Post(':id/accept')
  accept(@Param('id', ParseIntPipe) id: number, @Req() req: AgentRequest) {
    return this.requests.accept(this.uid(req), id);
  }

  @Post(':id/reject')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: RejectCollectionRequestDto,
    @Req() req: AgentRequest,
  ) {
    return this.requests.reject(this.uid(req), id, body?.reason ?? '');
  }

  @Post(':id/collect')
  collect(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CollectCollectionRequestDto,
    @Req() req: AgentRequest,
  ) {
    return this.requests.collect(this.uid(req), id, body);
  }

  @Post(':id/cancel')
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CancelCollectionRequestDto,
    @Req() req: AgentRequest,
  ) {
    return this.requests.cancel(this.uid(req), id, body.reason);
  }
}
