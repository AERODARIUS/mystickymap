export const DEFAULT_FRAUD_DEFENSE_PROJECT_ID = 'mystickymap';
export const DEFAULT_FRAUD_DEFENSE_SITE_KEY = '6LdJoEMuAAAAACIu4BTN3Us4LqYUAvJM0jhxIFRn';
export const DEFAULT_FRAUD_DEFENSE_MIN_SCORE = 0.3;

export const ALLOWED_FRAUD_DEFENSE_ACTIONS = new Set([
  'LOGIN',
  'SIGNUP',
  'PASSWORD_RESET',
  'VERIFY_EMAIL',
  'CONTACT_FORM',
  'CREATE_NOTE',
  'CREATE_COMMENT',
  'REPORT_ABUSE',
]);

export interface FraudDefenseVerifyRequest {
  token?: unknown;
  action?: unknown;
}

export interface FraudDefenseVerifyResult {
  statusCode: number;
  body: {
    verified: boolean;
    enforced: boolean;
    score?: number;
    reasons?: string[];
    error?: string;
  };
}

function getMinScore(): number {
  const raw = Number(process.env.RECAPTCHA_ENTERPRISE_MIN_SCORE);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) {
    return raw;
  }
  return DEFAULT_FRAUD_DEFENSE_MIN_SCORE;
}

export async function verifyFraudDefenseAssessment(
  payload: FraudDefenseVerifyRequest
): Promise<FraudDefenseVerifyResult> {
  const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
  const action = typeof payload?.action === 'string' ? payload.action.trim() : '';

  if (!action || !ALLOWED_FRAUD_DEFENSE_ACTIONS.has(action)) {
    return {
      statusCode: 400,
      body: {
        verified: false,
        enforced: false,
        error: 'invalid_action',
      },
    };
  }

  const apiKey = process.env.RECAPTCHA_ENTERPRISE_API_KEY?.trim() || '';
  if (!apiKey) {
    return {
      statusCode: 200,
      body: {
        verified: true,
        enforced: false,
        error: 'assessment_key_not_configured',
      },
    };
  }

  if (!token || token.length > 4096) {
    return {
      statusCode: 400,
      body: {
        verified: false,
        enforced: true,
        error: 'missing_or_invalid_token',
      },
    };
  }

  const projectId =
    process.env.RECAPTCHA_ENTERPRISE_PROJECT_ID?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.GCLOUD_PROJECT?.trim() ||
    DEFAULT_FRAUD_DEFENSE_PROJECT_ID;
  const siteKey =
    process.env.RECAPTCHA_ENTERPRISE_SITE_KEY?.trim() ||
    process.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY?.trim() ||
    DEFAULT_FRAUD_DEFENSE_SITE_KEY;

  try {
    const response = await fetch(
      `https://recaptchaenterprise.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/assessments?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: {
            token,
            expectedAction: action,
            siteKey,
          },
        }),
        signal: AbortSignal.timeout(5_000),
      }
    );

    if (!response.ok) {
      return {
        statusCode: 502,
        body: {
          verified: false,
          enforced: true,
          error: 'assessment_upstream_error',
        },
      };
    }

    const assessment = (await response.json()) as {
      tokenProperties?: { valid?: boolean; action?: string; invalidReason?: string };
      riskAnalysis?: { score?: number; reasons?: string[] };
    };

    const isTokenValid = Boolean(assessment.tokenProperties?.valid);
    const actionMatches = assessment.tokenProperties?.action === action;
    const score =
      typeof assessment.riskAnalysis?.score === 'number' ? assessment.riskAnalysis.score : 0;
    const minScore = getMinScore();

    if (!isTokenValid || !actionMatches || score < minScore) {
      return {
        statusCode: 403,
        body: {
          verified: false,
          enforced: true,
          score,
          reasons: assessment.riskAnalysis?.reasons,
          error: 'security_verification_failed',
        },
      };
    }

    return {
      statusCode: 200,
      body: {
        verified: true,
        enforced: true,
        score,
        reasons: assessment.riskAnalysis?.reasons,
      },
    };
  } catch {
    return {
      statusCode: 502,
      body: {
        verified: false,
        enforced: true,
        error: 'assessment_request_failed',
      },
    };
  }
}
