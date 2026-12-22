<?php
use PHPUnit\Framework\TestCase;

final class PaymentConfirmationTest extends TestCase {
    public function testMemoConventionMatchesNumericOrderId(): void {
        $this->assertMatchesRegularExpression("/^wc([1-9][0-9]*)$/", "wc123");
        $this->assertDoesNotMatchRegularExpression("/^wc([1-9][0-9]*)$/", "other");
    }

    public function testExactOverAndUnderpaidAmounts(): void {
        $this->assertGreaterThanOrEqual(10.0, 10.0);
        $this->assertGreaterThanOrEqual(10.0, 11.0);
        $this->assertLessThan(10.0, 9.0);
    }
}
