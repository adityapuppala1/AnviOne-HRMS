import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  createChannelInputSchema,
  createDirectChannelInputSchema,
  sendMessageInputSchema,
} from "@anvi/contracts";
import { PlatformStore } from "./platform.store";
import { ChatStore } from "./chat.store";
import type { AppRequest } from "./auth";

@Controller()
export class ChatController {
  private readonly chat: ChatStore;

  constructor(@Inject(PlatformStore) store: PlatformStore) {
    this.chat = new ChatStore(store);
  }

  @Get("api/v1/chat/channels")
  channels(@Req() req: AppRequest) {
    return this.chat.listChannels(req.actor);
  }

  @Post("api/v1/chat/channels")
  createChannel(@Req() req: AppRequest, @Body() body: unknown) {
    const input = createChannelInputSchema.parse(body);
    return this.chat.createChannel(req.actor, input);
  }

  @Get("api/v1/chat/channels/:channelId/messages")
  messages(@Req() req: AppRequest, @Param("channelId") channelId: string) {
    return this.chat.getMessages(req.actor, channelId);
  }

  @Post("api/v1/chat/channels/:channelId/messages")
  sendMessage(
    @Req() req: AppRequest,
    @Param("channelId") channelId: string,
    @Body() body: unknown,
  ) {
    const input = sendMessageInputSchema.parse(body);
    return this.chat.sendMessage(req.actor, channelId, input.message);
  }

  @Post("api/v1/chat/channels/:channelId/read")
  markRead(@Req() req: AppRequest, @Param("channelId") channelId: string) {
    return this.chat.markChannelRead(req.actor, channelId);
  }

  @Post("api/v1/chat/direct")
  createDirect(@Req() req: AppRequest, @Body() body: unknown) {
    const input = createDirectChannelInputSchema.parse(body);
    return this.chat.createDirectChannel(req.actor, input.recipientEmployeeId);
  }

  @Get("api/v1/chat/colleagues")
  colleagues(@Req() req: AppRequest) {
    return this.chat.listColleagues(req.actor);
  }
}
