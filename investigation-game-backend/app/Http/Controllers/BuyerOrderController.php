<?php

namespace App\Http\Controllers;

use App\Services\Payments\BuyerOrderProjection;
use App\Services\Payments\BuyerOrders;
use App\Services\Payments\CaseQuoteService;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class BuyerOrderController extends Controller
{
    public function __construct(private BuyerOrders $service) {}

    private function fields(Request $request, array $rules): array
    {
        $extra = array_diff(array_keys($request->all()), array_keys($rules));
        if ($extra) {
            throw ValidationException::withMessages([reset($extra) => 'Unexpected field.']);
        }

        return $request->validate($rules);
    }

    public function store(Request $request)
    {
        $data = $this->fields($request, ['case_id' => 'required|integer|min:1', 'replace_order_id' => 'sometimes|ulid']);

        return response()->json($this->service->open($request->user(), $data['case_id'], $data['replace_order_id'] ?? null))->header('Cache-Control', 'private, no-store');
    }

    public function index(Request $request)
    {
        $request->validate(['cursor' => 'sometimes|string|max:512']);
        if ($request->filled('cursor')) {
            $decoded = base64_decode(strtr($request->input('cursor'), '-_', '+/'), true);
            $position = $decoded === false ? null : json_decode($decoded, true);
            if (! is_array($position) || ! is_string($position['id'] ?? null)
                || ! Str::isUlid($position['id'])
                || ! is_string($position['issued_at'] ?? null)
                || ! preg_match('/\A\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\z/', $position['issued_at'])
                || ($position['_pointsToNextItems'] ?? null) !== true) {
                throw ValidationException::withMessages(['cursor' => 'Invalid order cursor.']);
            }
        }
        $orders = $this->service->orders($request->user())->orderByDesc('issued_at')->orderByDesc('id')
            ->cursorPaginate(20, ['id', 'reference', 'case_id', 'issued_at', 'quoted_usd_cents']);

        return response()->json(['orders' => $orders->items(), 'next_cursor' => $orders->nextCursor()?->encode()]);
    }

    private function qrPath(object $order): ?string
    {
        return CaseQuoteService::availableReceiver($order->receiver_version, $order->receiver_id)['qr_path'] ?? null;
    }

    public function qr(Request $request, string $order)
    {
        $row = $this->service->orders($request->user())->where('id', $order)->firstOrFail();
        abort_if(Carbon::parse($row->expires_at, 'UTC')->isPast(), 409);
        abort_if(DB::table('transfer_claims')->where('order_id', $order)->exists()
            || DB::table('case_ownerships')->where(['buyer_id' => $request->user()->id, 'case_id' => $row->case_id])->exists(), 409);
        $path = $this->qrPath($row);
        abort_unless($path, 404);

        return response()->download($path, 'wallet-qr.'.pathinfo($path, PATHINFO_EXTENSION), ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff']);
    }

    public function history(Request $request, string $order, BuyerOrderProjection $projection)
    {
        $this->service->orders($request->user())->where('id', $order)->firstOrFail();
        $data = $request->validate(['before' => 'required|integer|min:1']);

        return response()->json($projection->historyPage($order, $data['before']));
    }

    public function show(Request $request, string $order, BuyerOrderProjection $projection)
    {
        return response()->json($projection->detail($request->user(), $order));
    }

    private function submit(Request $request, string $order, array $rules, ?int $claim = null)
    {
        $this->service->orders($request->user())->where('id', $order)->firstOrFail();
        $this->service->submit($request->user(), $order, $this->fields($request, $rules), $claim);

        return response()->json(['saved' => true])->header('Cache-Control', 'private, no-store');
    }

    public function claim(Request $request, string $order)
    {
        return $this->submit($request, $order, ['transaction_number' => 'required|string|max:255', 'additional_transfer' => 'sometimes|boolean']);
    }

    public function correct(Request $request, string $order, int $claim)
    {
        return $this->submit($request, $order, ['transaction_number' => 'required|string|max:255', 'expected_version' => 'required|integer|min:1', 'request_id' => 'required|uuid'], $claim);
    }

    public function message(Request $request, string $order)
    {
        return $this->submit($request, $order, ['message' => 'required|string|max:2000', 'request_id' => 'required|uuid']);
    }
}
