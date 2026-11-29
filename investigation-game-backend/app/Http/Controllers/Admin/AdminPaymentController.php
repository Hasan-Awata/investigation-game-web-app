<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\Payments\OperatorPaymentProjection;
use App\Services\Payments\PaymentReview;
use App\Services\Payments\TelegramDelivery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class AdminPaymentController extends Controller
{
    private const AMOUNT = 'regex:/\A[0-9]{1,12}(\.[0-9]{1,4})?\z/';

    public function __construct(private PaymentReview $review, private OperatorPaymentProjection $projection) {}

    public function index(Request $request): JsonResponse
    {
        $input = $request->validate(['view' => 'sometimes|in:pending,refunds,settled,telegram', 'cursor' => 'sometimes|required|string|max:512']);
        $view = $input['view'] ?? 'pending';

        return response()->json($this->projection->queue($view, $this->cursor($view, $input['cursor'] ?? null)));
    }

    private function cursor(string $view, ?string $encoded): ?Cursor
    {
        if ($encoded === null) {
            return null;
        }
        $json = base64_decode(strtr($encoded, '-_', '+/'), true);
        $position = $json === false ? null : json_decode($json, true);
        $valid = is_array($position) && ($position['_pointsToNextItems'] ?? null) === true && match ($view) {
            'settled', 'telegram' => is_string($position['order_id'] ?? null) && Str::isUlid($position['order_id']),
            'refunds' => is_int($position['claim_id'] ?? null) && $position['claim_id'] > 0,
            default => is_int($position['claim_id'] ?? null) && $position['claim_id'] > 0
                && is_string($position['due_at'] ?? null) && preg_match('/\A\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\z/', $position['due_at']),
        };
        if (! $valid) {
            throw ValidationException::withMessages(['cursor' => 'Invalid payment cursor.']);
        }

        return Cursor::fromEncoded($encoded);
    }

    public function show(Request $request, string $order): JsonResponse
    {
        $input = $request->validate(['claim' => 'sometimes|integer|min:1', 'before' => 'sometimes|integer|min:1', 'before_history' => 'sometimes|integer|min:1']);

        return response()->json($this->projection->detail($order, $input['claim'] ?? null, $input['before'] ?? null, $input['before_history'] ?? null));
    }

    private function evidence(Request $request): array
    {
        $input = $request->validate([
            'action' => 'required|in:approve,decline,needs_correction',
            'expected_version' => 'required|integer|min:1',
            'observed' => 'exclude_if:action,needs_correction|required|array:provider,receiver_id,number,amount,currency,transferred_at,reference,disputed',
            'observed.provider' => 'exclude_if:action,needs_correction|required|string|max:32',
            'observed.receiver_id' => 'exclude_if:action,needs_correction|required|string|max:64',
            'observed.number' => 'exclude_if:action,needs_correction|required|string|max:255',
            'observed.amount' => ['exclude_if:action,needs_correction', 'required', 'string', self::AMOUNT],
            'observed.currency' => ['exclude_if:action,needs_correction', 'required', 'string', 'regex:/\A[A-Z]{3}\z/'],
            'observed.transferred_at' => 'exclude_if:action,needs_correction|required|date_format:Y-m-d\TH:i:sP',
            'observed.reference' => 'exclude_if:action,needs_correction|nullable|string|max:255',
            'observed.disputed' => 'exclude_if:action,needs_correction|sometimes|boolean',
            'agreed_usd_cents' => 'exclude_if:action,needs_correction|sometimes|integer|min:1|max:4294967295',
            'agreement_reason' => 'exclude_if:action,needs_correction|required_with:agreed_usd_cents|string|max:500',
            'message' => 'required_if:action,needs_correction|nullable|string|max:500',
        ]);
        // Preserve canonical key order and types across preview and command payloads.
        if (isset($input['observed'])) {
            $input['observed']['disputed'] = in_array($input['observed']['disputed'] ?? false, [true, 1, '1'], true);
            ksort($input['observed']);
        }
        $input['expected_version'] = (int) $input['expected_version'];
        if (isset($input['agreed_usd_cents'])) {
            $input['agreed_usd_cents'] = (int) $input['agreed_usd_cents'];
        }
        ksort($input);

        return $input;
    }

    public function preview(Request $request, string $order, int $claim): JsonResponse
    {
        return response()->json($this->review->preview($order, $claim, $this->evidence($request)));
    }

    public function decision(Request $request, string $order, int $claim): JsonResponse
    {
        $input = $request->validate(['request_id' => 'required|uuid', 'confirmation' => ['required', 'regex:/\A[a-f0-9]{64}\z/']]);

        return response()->json($this->review->decide($request->user(), $order, $claim, $this->evidence($request), $input['request_id'], $input['confirmation']));
    }

    public function message(Request $request, string $order): JsonResponse
    {
        $input = $request->validate(['message' => 'required|string|max:2000', 'request_id' => 'required|uuid']);
        $this->review->reply($request->user(), $order, $input['message'], $input['request_id']);

        return response()->json(['saved' => true]);
    }

    public function refund(Request $request, string $order, int $claim): JsonResponse
    {
        $input = $request->validate([
            'amount' => ['required', 'string', self::AMOUNT],
            'currency' => ['required', 'string', 'regex:/\A[A-Z]{3}\z/'],
            'outgoing_number' => 'required|string|max:255',
            'idempotency_key' => 'required|uuid',
            'expected_version' => 'sometimes|integer|min:1',
        ]);

        return response()->json($this->review->refund($request->user(), $order, $claim, $input));
    }

    public function telegram(Request $request, string $order, string $action, TelegramDelivery $delivery): JsonResponse
    {
        $input = $request->validate([
            'expected_version' => 'required|integer|min:1',
            'message_id' => $action === 'reconcile' ? ['required', 'string', 'regex:/\A[1-9][0-9]{0,9}\z/'] : 'prohibited',
            'confirmed' => $action === 'retry' ? 'prohibited' : 'required|accepted',
        ]);
        $delivery->recover($request->user(), $order, $action, (int) $input['expected_version'], $input['message_id'] ?? null);

        return response()->json(['saved' => true]);
    }
}
