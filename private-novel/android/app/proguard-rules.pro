-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable

# Capacitor plugins & plugin annotations
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    <init>(...);
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.Permission <methods>;
    @com.getcapacitor.PluginMethod public <methods>;
}
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep class com.capacitorjs.plugins.** { *; }

# App native components & custom WebView inflated from XML
-keep class vn.thuphong.reader.MainActivity { *; }
-keep class vn.thuphong.reader.KeepAliveWebView { *; }
-keep class vn.thuphong.reader.BackgroundWorkService { *; }
-keep class vn.thuphong.reader.OtaBundleManager { *; }
-keep class com.getcapacitor.CapacitorWebView { *; }
-keep class com.getcapacitor.Bridge { *; }
-keep class com.getcapacitor.BridgeWebViewClient { *; }
-keep class com.getcapacitor.MessageHandler { *; }

# WebView JavascriptInterface & WebMessageListener reflection/JNI hooks
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class * extends android.webkit.WebViewClient {
    public *;
}
