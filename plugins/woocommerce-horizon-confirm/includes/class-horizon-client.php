<?php
class Stellar_Horizon_Client {
    private string $baseUrl;
    public function __construct(string $network = "testnet") {
        $this->baseUrl = $network === "mainnet"
            ? "https://horizon.stellar.org"
            : "https://horizon-testnet.stellar.org";
    }
    public function payments(string $address, string $cursor = "", int $limit = 200): array {
        $url = $this->baseUrl . "/accounts/" . rawurlencode($address) . "/payments";
        $query = [];
        if ($cursor !== "") $query["cursor"] = $cursor;
        $query["limit"] = (string) $limit;
        $query["order"] = "asc";
        $response = wp_remote_get($url . "?" . http_build_query($query), ["timeout" => 15]);
        if (is_wp_error($response)) throw new RuntimeException($response->get_error_message());
        $status = wp_remote_retrieve_response_code($response);
        if ($status !== 200) throw new RuntimeException("Horizon returned HTTP " . $status);
        $body = json_decode(wp_remote_retrieve_body($response), true);
        return is_array($body) && isset($body["_embedded"]["records"]) ? $body["_embedded"]["records"] : [];
    }
}
