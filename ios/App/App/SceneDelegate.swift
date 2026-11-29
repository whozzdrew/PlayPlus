import UIKit
import WebKit
import Capacitor

class PlayPlusViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView = self.webView else { return }

        // Block window.open, target="_blank" popups, and app-store / ad redirects in all frames (including embeds)
        let blockScript = """
        (function() {
          window.open = function() { return null; };
          document.addEventListener('click', function(e) {
            var el = e.target && e.target.closest ? e.target.closest('a') : null;
            if (!el) return;
            var href = (el.getAttribute('href') || '').toLowerCase();
            if (el.target === '_blank' || href.startsWith('itms') || href.includes('apps.apple.com') || href.startsWith('intent:') || href.startsWith('market:')) {
              e.preventDefault();
              e.stopPropagation();
            }
          }, true);
        })();
        """
        let userScript = WKUserScript(source: blockScript, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        webView.configuration.userContentController.addUserScript(userScript)
        webView.uiDelegate = self
        webView.navigationDelegate = self
    }
}

extension PlayPlusViewController: WKUIDelegate {
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        // Never allow popups or external Safari/App Store launches from embeds
        return nil
    }
}

extension PlayPlusViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        let scheme = (url.scheme ?? "").lowercased()
        let host = (url.host ?? "").lowercased()

        // Always block App Store, deep-link, and ad-scheme redirects
        if scheme == "itms" || scheme == "itms-apps" || scheme == "itms-appss" || scheme == "intent" || scheme == "market" || host.contains("apps.apple.com") || host.contains("itunes.apple.com") {
            decisionHandler(.cancel)
            return
        }

        // Block popup requests (targetFrame == nil)
        if navigationAction.targetFrame == nil {
            decisionHandler(.cancel)
            return
        }

        // Prevent third-party embeds from hijacking the main app frame
        if navigationAction.targetFrame?.isMainFrame == true {
            let isAppOrigin = scheme == "capacitor" || host == "localhost" || host == "127.0.0.1" || scheme == "about"
            if !isAppOrigin {
                decisionHandler(.cancel)
                return
            }
        }

        decisionHandler(.allow)
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = PlayPlusViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
