# Stellar Tags — Java Webhook Verifier

A zero-dependency Java 17 library that verifies incoming [Stellar Tags](https://github.com/stellar-tags) webhook signatures.

## Signature scheme

| Header | Description |
|---|---|
| `Stellar-Signature` | Hex-encoded HMAC-SHA256 of `Stellar-Timestamp + "." + raw body`. **Preferred.** |
| `Stellar-Timestamp` | ISO-8601 UTC dispatch time. Rejected if older than 5 minutes or more than 1 minute in the future. |
| `X-Webhook-Signature` | Legacy body-only HMAC. Accepted only when you opt in (see below). |

All comparisons are constant-time (`MessageDigest.isEqual`).

## Requirements

- Java 17 or later
- Gradle 8.x (the wrapper is included — no installation required)

## Build & test

```bash
cd sdks/java-webhook-verify
./gradlew build          # compiles + runs the full JUnit 5 suite
./gradlew test           # tests only
./gradlew jar            # produces build/libs/java-webhook-verify-1.0.0.jar
```

> **Windows:** replace `./gradlew` with `gradlew.bat`.

## Setup

1. Copy the env example and fill in your secret:

   ```bash
   cp .env.example .env
   # edit .env and set WEBHOOK_SECRET=<your secret from the Stellar Tags dashboard>
   ```

2. Add the library JAR to your project's classpath:

   ```
   build/libs/java-webhook-verify-1.0.0.jar
   ```

   Or, if you publish to a local Maven repository:

   ```bash
   ./gradlew publishToMavenLocal
   ```

   Then add to your `build.gradle`:

   ```groovy
   dependencies {
       implementation 'com.stellartags:java-webhook-verify:1.0.0'
   }
   ```

## Basic usage

```java
import com.stellartags.webhook.WebhookVerifier;
import com.stellartags.webhook.WebhookVerificationException;
import com.stellartags.webhook.VerificationError;

// rawBody  — the exact bytes from the HTTP request (do NOT parse/re-serialise)
// headers  — a Map<String, String> of request headers
// secret   — your webhook secret (keep in an environment variable, never in source)

try {
    WebhookVerifier.verify(rawBody, headers, secret);
    // signature is valid and the timestamp is fresh — process the payload
} catch (WebhookVerificationException e) {
    // e.getError() is one of: MISSING_SIGNATURE, MISSING_TIMESTAMP,
    //   INVALID_TIMESTAMP, TIMESTAMP_EXPIRED, TIMESTAMP_TOO_FAR_IN_FUTURE,
    //   INVALID_SIGNATURE
    System.err.println("Webhook rejected: " + e.getError() + " — " + e.getMessage());
    // return HTTP 401
}
```

### Accepting the legacy scheme

```java
import com.stellartags.webhook.VerifyOptions;

VerifyOptions opts = new VerifyOptions().setAcceptLegacy(true);
WebhookVerifier.verify(rawBody, headers, secret, opts);
```

## Spring Boot — HandlerInterceptor example

```java
import com.stellartags.webhook.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.Enumeration;
import java.util.HashMap;
import java.util.Map;

/**
 * Intercepts every request to /webhook/** and verifies the Stellar Tags
 * signature before the controller sees it.
 *
 * Register this interceptor in a WebMvcConfigurer:
 *
 *   registry.addInterceptor(new StellarWebhookInterceptor(secret))
 *           .addPathPatterns("/webhook/**");
 *
 * Important: configure Spring to preserve the raw body by using
 * HttpServletRequest.getInputStream() or a ContentCachingRequestWrapper
 * before the body is consumed by the framework.
 */
public class StellarWebhookInterceptor implements HandlerInterceptor {

    private final String secret;

    public StellarWebhookInterceptor(String secret) {
        this.secret = secret;
    }

    @Override
    public boolean preHandle(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler) throws Exception {

        byte[] rawBody = request.getInputStream().readAllBytes();

        Map<String, String> headers = new HashMap<>();
        Enumeration<String> names = request.getHeaderNames();
        while (names.hasMoreElements()) {
            String name = names.nextElement();
            headers.put(name, request.getHeader(name));
        }

        try {
            WebhookVerifier.verify(rawBody, headers, secret);
            // Store the body so the controller can read it.
            request.setAttribute("rawBody", rawBody);
            return true;
        } catch (WebhookVerificationException ex) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json");
            response.getWriter().write(
                "{\"error\":\"" + ex.getError() + "\",\"message\":\"" + ex.getMessage() + "\"}");
            return false;
        }
    }
}
```

### Spring Boot controller

```java
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletRequest;

@RestController
public class WebhookController {

    @PostMapping("/webhook/stellar")
    public void handleWebhook(HttpServletRequest request) throws Exception {
        // The interceptor already verified the signature and stored the raw body.
        byte[] rawBody = (byte[]) request.getAttribute("rawBody");
        // parse and handle the event…
    }
}
```

## Error codes

| `VerificationError` | Meaning |
|---|---|
| `MISSING_SIGNATURE` | No signature header found in the request. |
| `MISSING_TIMESTAMP` | `Stellar-Signature` present but no timestamp header. |
| `INVALID_TIMESTAMP` | Timestamp header cannot be parsed as ISO-8601 UTC. |
| `TIMESTAMP_EXPIRED` | Timestamp is older than 5 minutes — possible replay attack. |
| `TIMESTAMP_TOO_FAR_IN_FUTURE` | Timestamp is more than 1 minute in the future. |
| `INVALID_SIGNATURE` | HMAC does not match — body or headers were tampered with. |

## Security notes

- Always load the secret from an environment variable or a secrets manager, not from source code.
- Never log or expose the raw secret.
- Use `express.raw()` / `request.getInputStream()` to capture bytes before any framework parses the body — re-serialising JSON can silently change whitespace and invalidate the signature.
- Rotate your webhook secret immediately if you suspect it has been leaked.
