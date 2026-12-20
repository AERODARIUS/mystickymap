declare const __BUILD_INFO__: {
  sha: string;
  version: string;
  builtAt: string;
  environment: string;
};

export const buildInfo = typeof __BUILD_INFO__ === 'undefined'
  ? { sha: 'local', version: 'dev', builtAt: '', environment: 'development' }
  : __BUILD_INFO__;
