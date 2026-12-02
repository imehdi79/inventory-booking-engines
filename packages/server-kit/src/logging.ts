import { Module, type DynamicModule } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import { getLogContext } from './log-context.js';
import { resolveRequestId } from './request-id.js';

/** nestjs-pino; the mixin adds requestId, orgId and userId from the request context (see setLogContextProvider). */
@Module({})
export class LoggingModule {
  static forRoot(level: string): DynamicModule {
    return {
      module: LoggingModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: {
            level,
            genReqId: (req: IncomingMessage, res: ServerResponse) => resolveRequestId(req, res),
            mixin: () => {
              const { requestId, orgId, userId } = getLogContext();
              return { requestId, orgId, userId };
            },
            redact: ['req.headers.authorization'],
            autoLogging: {
              ignore: (req: IncomingMessage) => /^\/(health|ready)\b/.test(req.url ?? ''),
            },
          },
        }),
      ],
      exports: [LoggerModule],
    };
  }
}
