import { platformRequest } from '@/server/platform-bff';

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return platformRequest(req, (await ctx.params).path.join('/'));
}

export { handle as GET, handle as POST };
