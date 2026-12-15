import path from 'path';
import config from '../../vite.config.default';

export default config(
  {
    protobuf: path.resolve(__dirname, 'src/index.ts'),
  },
  'rrwebProtobuf',
);
