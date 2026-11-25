<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

final class RequireAdminGrant
{
    public function handle(Request $request, Closure $next): Response
    {
        $token = $request->user()->currentAccessToken();
        $grant = $request->header('X-Admin-Grant');

        if ($token instanceof PersonalAccessToken && $token->exists && is_string($grant)
            && preg_match('/\A[0-9a-f]{64}\z/', $grant)
            && DB::table('admin_grants')->where('token_id', $token->id)
                ->where('digest', hash('sha256', $grant))->where('expires_at', '>', now())->exists()) {
            return $next($request);
        }

        return response()->json(['error' => 'ADMIN_GRANT_REQUIRED', 'message' => 'Administrator verification required.'], 428);
    }
}
