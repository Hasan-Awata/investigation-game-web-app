<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class RequirePaymentOperator
{
    public function handle(Request $request, Closure $next): Response
    {
        $operator = config('payments.operator_id');
        abort_unless($operator && (string) $operator === (string) $request->user()->id, 403);

        return $next($request);
    }
}
